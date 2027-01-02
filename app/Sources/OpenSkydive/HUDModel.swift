// State of the command bar. The run phase (idle, running, queued, finished, failed) and listening
// are independent, so a run keeps receiving events while the user speaks. Text sent while a run is
// going steers it; after a run ends it continues the same thread until the user starts a new task
// (⌘N). Esc, the stop button or the stop hotkey stops listening first, then the run.
import Foundation
import CoreGraphics

@MainActor
final class HUDModel: ObservableObject {
    enum Phase: Equatable { case idle, running, queued, finished(Bool), failed(String) }
    /// What the next message does: steer the run, continue the last one, or start afresh.
    enum Mode: Equatable { case fresh, steer, continueLast }

    @Published var phase: Phase = .idle
    /// The run ended because nothing can decide (signed out, no model): the output card offers Sign in.
    @Published var offersSignIn = false
    /// Opens Settings > Account (HUDController).
    var openAccount: (() -> Void)?
    /// A hosted run was refused for missing approvals: the card offers Allow, which opens the permissions page.
    @Published var offersPermissions = false
    /// A task refused in a browser that is off (issue #65): the card offers to turn it on, after a confirmation.
    @Published var offersBrowser: String?
    /// System speech heard sound but produced no text (issue #136): the card offers Settings > Voice in one press.
    @Published var offersVoiceSettings = false
    /// Voice feedback is on but this run's lines cannot be spoken (signed out, no plan, offline): the card says why (HUDModel+Speech).
    @Published var voiceNote: String?
    var openPermissions: (() -> Void)?
    var openVoiceSettings: (() -> Void)?
    @Published var isListening = false
    /// The payment step the service holds for the user's answer (HUDModel+Consent, ConsentBar).
    @Published var consent: PaymentConsent?
    @Published var text = "" { didSet { if text.isEmpty { fieldHeard = false } } }
    @Published var levels: [CGFloat] = Array(repeating: 0.12, count: 5)
    @Published var activity = ""
    /// What the run did, newest last: the output card shows it when expanded. Reset by each new run.
    @Published private(set) var transcript: [String] = []
    /// The floating output card shows the whole transcript (OutputFloat grows its panel downward).
    @Published var outputOpen = false
    @Published var outputSmall = false // no room off the screen board: the closed card is a one-line capsule (BoardKeepOut)
    /// The Agent menu's card is open: HUDController grows the bar's panel for it.
    @Published var expanded = false
    /// Set with `expanded` while a status-row menu's card (Voice or Agent) is open.
    var menuOpen = false
    /// The status-row menus whose card needs the panel's extra room. One card melting back must not
    /// shrink the panel under another that has just opened.
    private var menusNeedingRoom = Set<String>()

    func menu(_ name: String, needsRoom: Bool) {
        if needsRoom { menusNeedingRoom.insert(name) } else { menusNeedingRoom.remove(name) }
        menuOpen = !menusNeedingRoom.isEmpty
        expanded = menuOpen
    }
    private(set) var streaming = false
    /// Under "I'm all ears…": the language, or what became of the last take (sent or left out).
    @Published var listeningLanguage = "" { didSet { listeningLocalModel = nil } }
    /// The on-device model hearing the take while the line is "Listening · <model> · on this computer" (set after the line).
    @Published var listeningLocalModel: String?
    @Published private(set) var queued: [String] = []
    /// Whether each queued instruction came by voice, in the same order.
    private var queuedHeard: [Bool] = []
    /// The field holds words a voice take put there, maybe edited since (HUDModel+Voice); emptying the field clears it.
    var fieldHeard = false
    /// Bumped whenever the bar takes key, so the view puts the caret in the input field.
    @Published var focusRequest = 0
    /// The last run of the current thread; the next message continues it unless `startFresh`.
    @Published private(set) var lastRunID: String?
    /// Set by "New task": the next message starts a new thread (replacing a running task).
    @Published private(set) var startFresh = false
    /// Recent replies for "say that again" (ReplyRecall); `recalled` is bumped each time one is shown again.
    let recall = ReplyRecall()
    @Published private(set) var recalled = 0

    let supervisor: ServiceSupervisor
    let settings: AppSettings
    /// `(agentID, agentName, screenPoint, stepDescription)` for every acting agent.
    /// The last value: a step of this bar's own active run, not of another client's.
    var onStep: ((String, String, CGPoint?, String, Bool) -> Void)?
    /// Passes the active agent id for this command bar's run when it finishes.
    var onRunEnded: ((String?) -> Void)?
    /// A task beside the bar's own ended (SideTasks.swift): its agent id, whether it is done, and its result.
    var onSideEnded: ((String, Bool, String) -> Void)?
    let sideTasks = SideTasks()
    var onRunStarted: (() -> Void)?
    /// A correction went to the running task: the bar steps aside again, like at the start of a run.
    var onSteered: (() -> Void)?
    /// "退出" / "stop" said to the bar (HUDModel+Exit.swift): true quits the app, false collapses the bar.
    var onExitVoice: ((Bool) -> Void)?
    /// A payment question opened (nil) or ended (was it allowed): HUDController shows the bar for it.
    var onConsent: ((Bool?) -> Void)?
    let voice = VoiceSession()
    var runID: String?
    var activeAgentID: String?
    /// Corrections typed after a run was requested but before its run_id arrived.
    private var pending: [(text: String, context: [String: Any]?)] = []
    /// Runs that ended here; their late events must not touch the run that follows.
    var ended: Set<String> = []
    /// Runs other clients started while the bar had none of its own (the service is shared).
    private var foreign: Set<String> = []
    /// A run's end that came before its id (EarlyEnds.swift).
    private var early = EarlyEnds()
    /// What was under the pointer when the user started speaking or opened the bar.
    var pointer: PointerContext?
    /// Point shots of the take in progress (PointMarks).
    lazy var pointMarks = PointMarks(model: self)
    private var eventsTask: Task<Void, Never>?

    init(supervisor: ServiceSupervisor, settings: AppSettings) {
        self.supervisor = supervisor
        self.settings = settings
        // Instructions queued while the service or its agent loop was unavailable go out once it answers.
        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.flushQueue() }
        }
        // A Mars Voice take on an on-device model (moved there, or started there) says so in the listening line.
        NotificationCenter.default.addObserver(forName: MarsVoice.fallbackNotice, object: nil, queue: .main) { [weak self] note in
            let id = note.object as? String ?? ""
            let name = LocalVoiceModels.shared.model(id)?.displayName ?? id
            let first = note.userInfo?["reason"] as? String == "local-first"
            Task { @MainActor in
                self?.listeningLanguage = first ? String(ui: "Listening · \(name) · on this computer")
                    : String(ui: "Mars Voice unavailable · listening with \(name) on this computer")
                if first { self?.listeningLocalModel = name }
            }
        }
        // Subscribe to /events on launch so direct MCP agents show their cursors even before the bar opens.
        followEvents()
        followConsents()
    }

    var client: AgentClient { AgentClient(base: supervisor.baseURL) }
    var isBusy: Bool { phase == .running || isListening }

    var mode: Mode {
        if startFresh { return .fresh }
        if phase == .running { return .steer }
        return lastRunID != nil ? .continueLast : .fresh
    }

    /// Notes what is under the pointer now, unless the pointer is over the bar itself.
    func capturePointer() {
        if let ctx = PointerContext.capture() { pointer = ctx }
    }

    // MARK: Sending

    /// Sends the field, or `said` (a voice take) while the field keeps showing the next take.
    /// `voice`: the words came by voice (a take of voice mode or push-to-talk); the service then shows the task's steps in front (src/agent/stage.js)
    /// and may take one picture of the main screen for it (docs/screen-context.md). Typed text says "typed", and a take sent from the
    /// field "dictated": only typed words may open a terminal or a password manager (src/agent/kept-apps.js).
    func submit(_ said: String? = nil, point: [String: Any]? = nil, voice: Bool = false) {
        let instruction = (said ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !instruction.isEmpty else { return }
        let source = voice ? "voice" : said == nil && fieldHeard ? "dictated" : "typed"
        if said == nil { text = "" }
        if recallReply(instruction) { pointer = nil; return }
        var context = pointer?.json
        if let point { context = (context ?? [:]).merging(["point": point]) { $1 } }
        // Point shots off: the service takes no shot of its own for "this" (src/point/context.js); the pointer still goes.
        else if !settings.pointShots, context != nil { context?["point"] = ["shots": false] }
        context = (context ?? [:]).merging(["input": source]) { $1 }
        pointer = nil
        switch mode {
        case .steer:
            activity = String(ui: "Steering: \(instruction)")
            note(activity)
            onSteered?()
            if let runID {
                steerOrSplit(runID, instruction, context)
            } else {
                pending.append((instruction, context))
            }
        case .continueLast:
            begin(String(ui: "Continuing: \(instruction)"))
            let last = lastRunID
            Task {
                if let id = await client.steer(last, instruction, context: context) { started(id); return }
                // The service no longer knows that run (it restarted): continue its thread instead.
                await request(instruction, context: context, thread: nil)
            }
        case .fresh:
            let thread = startFresh ? "new" : nil
            startFresh = false
            begin(String(ui: "Planning…"))
            Task { await request(instruction, context: context, thread: thread) }
        }
    }

    /// Starts a new task on the next message; the current thread's history is left behind, and so
    /// is any text left in the field (an earlier, unsent instruction): a new task starts empty.
    func newTask() {
        SpeechOutput.shared.stop()
        startFresh = true
        lastRunID = nil
        text = ""
        if phase != .running && phase != .queued { phase = .idle; activity = ""; outputOpen = false }
        focusRequest += 1
    }

    /// The output card's close button: a finished, failed or queued result goes and the bar is idle again
    /// (the thread is kept; a queued instruction is dropped). Never closes a running task. `expired`: the card
    /// timed out (OutputExpiry), so a reply still being spoken carries on and the bar's field is left as it is.
    func dismissOutput(expired: Bool = false) {
        guard phase != .running && phase != .idle else { return }
        if !expired { SpeechOutput.shared.stop() }
        recall.release()
        queued.removeAll(); queuedHeard.removeAll()
        offersSignIn = false
        offersPermissions = false
        offersBrowser = nil
        offersVoiceSettings = false
        voiceNote = nil
        phase = .idle
        activity = ""
        outputOpen = false
        if !expired { focusRequest += 1 }
    }

    /// A reply shown again (ReplyRecall): the result card comes back with its own countdown.
    func showRecalled(_ line: String, ok: Bool) {
        offersSignIn = false
        offersPermissions = false
        offersBrowser = nil
        offersVoiceSettings = false
        voiceNote = nil
        activity = line
        transcript = [line]
        outputOpen = false
        phase = ok ? .finished(true) : .failed(line)
        recalled += 1
    }

    func begin(_ line: String) {
        SpeechOutput.shared.stop()
        recall.release()
        // A run this one replaces (a new task while running) must not finish it with its late events.
        if let runID { ended.insert(runID) }
        pending.removeAll(); early.drop()
        offersSignIn = false
        offersPermissions = false
        offersBrowser = nil
        offersVoiceSettings = false
        voiceNote = nil
        phase = .running
        runID = nil
        activity = line
        transcript = [line]
        streaming = false
        outputOpen = false
        NSLog("OpenSkydive: \(line.prefix(12)) run")
        followEvents()
        onRunStarted?()
    }

    private func request(_ instruction: String, context: [String: Any]?, thread: String?) async {
        switch await client.run(instruction, context: context, thread: thread) {
        case .started(let id):
            started(id)
        case .unavailable(let why):
            guard phase == .running, runID == nil else { return }
            queued.append(instruction)
            queuedHeard.append(context?["input"] as? String != "typed")
            pending.removeAll()
            phase = .queued
            activity = String(ui: "Queued: \(instruction) (\(why))")
            onRunEnded?(activeAgentID)
            activeAgentID = nil
        case .refused:
            guard phase == .running, runID == nil else { return }
            pending.removeAll()
            offersPermissions = true
            activity = String(ui: "Allow Screen Recording and Accessibility first: without them OpenSkydive cannot see or click, and no credits are used until then.")
            phase = .failed(activity)
            onRunEnded?(activeAgentID)
            activeAgentID = nil
            openPermissions?()
        }
    }

    /// The service answered with the run's id: corrections typed meanwhile go to it as steers.
    func started(_ id: String) {
        guard phase == .running, runID == nil else {
            // The run already ended (its events beat the HTTP answer): it is the one to continue.
            if phase != .running { lastRunID = startFresh ? nil : id }
            return
        }
        ended.remove(id)
        runID = id
        let queuedSteers = pending
        pending.removeAll()
        for p in queuedSteers { steerOrSplit(id, p.text, p.context) }
        for event in early.release(for: id) { handle(event) }
    }

    /// Steers the run. The scheduler (agent.concurrent) may start the words as a task of their own: the line then says
    /// so ("New task"), not "Steering", even when the running task's status already replaced it (the verdict takes a
    /// model call).
    private func steerOrSplit(_ run: String, _ instruction: String, _ context: [String: Any]?) {
        Task {
            if let id = await client.steer(run, instruction, context: context), id != run, runID == run, phase == .running {
                activity = String(ui: "New task: \(instruction)"); note(activity)
            }
        }
    }

    private func flushQueue() {
        guard phase == .queued, !queued.isEmpty, supervisor.health != nil else { return }
        text = queued.removeFirst()
        fieldHeard = queuedHeard.isEmpty ? false : queuedHeard.removeFirst()
        phase = .idle
        submit()
    }

    /// The Stop button and Esc while busy: one press ends voice mode (the microphone) and the task (its live video)
    /// together, as the voice key does; stopping only the microphone left the run and its screen capture going.
    func stop() {
        SpeechOutput.shared.stop()
        if refuseConsent("stopped") { // not paid; the service ends the task and says so
            if isListening { endVoice(send: false) }
        } else {
            stopRunAndVoice()
        }
    }

    /// The voice key's tap and RunBadge's stop control during a run: drops any take in progress, ends voice
    /// mode and stops the run, so nothing keeps listening after the task is gone.
    func stopRunAndVoice() {
        refuseConsent("stopped")
        if isListening { endVoice(send: false) }
        stopRun()
    }

    /// Ends the bar's run; voice mode, if on, is left as it is.
    func stopRun() {
        SpeechOutput.shared.stop()
        guard phase == .running else { return }
        let id = runID
        confirmStop(id, activity: activity, agent: activeAgentID) // HUDModel+StopConfirm: sent again until the service confirms
        markEnded(id)
        pending.removeAll()
        phase = .idle
        activity = String(ui: "Stopped")
        note(activity)
        outputOpen = false
        onRunEnded?(activeAgentID)
        activeAgentID = nil
    }

    /// Scripted screenshots only (HUDModel+Preview): a thread with a last run and its transcript.
    func previewThread(lastRun: String?, transcript lines: [String]) { lastRunID = lastRun; transcript = lines }

    /// Adds a line to the transcript (skipping a repeat) and ends any streamed text line.
    func note(_ line: String) {
        streaming = false
        guard transcript.last != line else { return }
        transcript.append(line)
        if transcript.count > 80 { transcript.removeFirst(transcript.count - 80) }
    }

    private func markEnded(_ id: String?) {
        guard let id else { return }
        ended.insert(id)
        if !startFresh { lastRunID = id }
        runID = nil
    }

    // MARK: Events

    private func followEvents() {
        guard eventsTask == nil else { return }
        let stream = client.events()
        eventsTask = Task { [weak self] in
            for await event in stream { self?.handle(event) }
        }
    }

    private func handle(_ event: AgentEvent) {
        if phase == .running, runID == nil, early.hold(event) { return }
        // A ring the planner drew (mark_screen) shows whoever's run it is: this bar's, a decider's or an MCP agent's.
        if pointMarks.take(event) { return } // a ring or pen strokes (mark_screen), or the screen board (BoardOverlay)
        // Step events drive the on-screen cursors for every agent, including direct MCP clients and
        // runs started by other callers; only this bar's own active run updates `activity`.
        if case .step(let run, let agentID, let agent, let app, let action, let label, let point) = event {
            if let run, ended.contains(run) { return } // a step that was on its way when its run ended moves no cursor
            let line = Self.describe(action: action, app: app, label: label)
            let name = Self.displayAgent(agent)
            let key = agentID ?? name
            let own = phase == .running && mine(run)
            sideTasks.step(run: run, agentID: key)
            if let run, phase != .running, run != runID, run != lastRunID, !ended.contains(run) {
                foreign.insert(run)
                if foreign.count > 200 { foreign.removeAll() }
            } else if run != nil, own {
                activeAgentID = key
                activity = line
                note(line)
            }
            onStep?(key, name, point, line, own)
            return
        }
        if case .final(let run, let ok, let text, _, _) = event, let id = sideTasks.ended(run) { onSideEnded?(id, ok, text); return }
        if phase != .running, let run = event.runID, run != runID, run != lastRunID, !ended.contains(run) {
            foreign.insert(run)
            if foreign.count > 200 { foreign.removeAll() }
            return
        }
        switch event {
        case .status(let run, let state, let message):
            guard mine(run), phase == .running else { return }
            if ["stopped", "error", "done"].contains(state) { finish(run, ok: state == "done", text: message ?? state); return }
            guard !activity.hasPrefix(String(ui: "Steering: \("")")) || message != "steered" else { return }
            let label = localizedLookup(state.capitalized)
            activity = message.map { "\(label) · \($0)" } ?? label
            note(activity)
        case .step, .mark, .board:
            break
        case .voice(let chunk):
            voiceEvent(chunk)
        case .text(let run, let delta):
            guard mine(run), phase == .running else { return }
            activity = String((activity + delta).suffix(120))
            if streaming, !transcript.isEmpty { transcript[transcript.count - 1] += delta } else { transcript.append(delta); streaming = true }
        case .final(let run, let ok, let text, let code, let offerSignIn):
            guard mine(run) else { return }
            offersSignIn = offerSignIn || code == "no_model" || code == "no_plan" || code == "free_used" // all fixed under Settings › Account
            offersBrowser = code.flatMap { $0.hasPrefix("browser_off:") ? String($0.dropFirst("browser_off:".count)) : nil }
            finish(run, ok: ok, text: text)
        }
    }

    /// An event belongs to the current run; before its id is known, any run that has not ended here.
    /// A voice event of this bar's run, also once it ended: the spoken answer arrives after the final event (the voice
    /// line is made from it), so an ended run of ours still speaks; another client's run never does.
    func ownsVoice(_ run: String?) -> Bool {
        guard let run else { return true }
        if run == runID { return true }
        return !foreign.contains(run) && (ended.contains(run) || run == lastRunID)
    }

    func mine(_ run: String?) -> Bool {
        guard let run else { return true }
        if let runID { return run == runID }
        return !ended.contains(run) && !foreign.contains(run) && run != lastRunID
    }

    private func finish(_ run: String?, ok: Bool, text: String) {
        guard phase == .running else { return }
        markEnded(runID ?? run)
        phase = ok ? .finished(true) : .failed(text)
        activity = text.isEmpty ? (ok ? String(ui: "Done") : String(ui: "Failed")) : text
        note(activity)
        recall.record(activity, ok: ok)
        onRunEnded?(activeAgentID)
        activeAgentID = nil
        // Corrections typed before the run's id arrived, for a run that ended that fast.
        guard !pending.isEmpty else { return }
        let rest = pending
        pending.removeAll()
        self.text = rest.map(\.text).joined(separator: "\n")
        fieldHeard = rest.contains { $0.context?["input"] as? String != "typed" }
        pointer = nil
        submit()
    }
}
