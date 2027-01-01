// The first-task page's logic (OnboardingVoice): one spoken take through the same engine as the command bar
// (SpeechEngine.preferred), the run it starts on the service's agent loop, and that run's steps and end from
// /events. A take with no speech stops after 12 s, so Mars Voice (billed per second) never listens idle.
// A run started with the voice key in the command bar counts too: with no run of its own pending, the page
// follows whichever run the service reports. Mirrors app-win Onboarding/OnboardingVoicePage.Run.cs.
import SwiftUI

@MainActor
final class OnboardingVoiceModel: ObservableObject {
    enum Tone { case plain, working, done, warn }
    /// What the card offers when something went wrong.
    enum Fallback: Equatable { case none, microphone, signIn, permissions, retry(String) }
    /// Which part of the page started a run: the one example (Try), or the user's own task (typed, a template, or spoken).
    enum RunKind { case example, own }

    @Published var title = String(ui: "Ready when you are")
    @Published var detail = String(ui: "Click the button above and speak one of the examples on the left. Nothing runs until you start.")
    @Published var tone = Tone.plain
    @Published var fallback = Fallback.none
    @Published var listening = false
    @Published var succeeded = false
    @Published var running = false
    @Published var level: CGFloat = 0
    @Published var typed = ""

    let hasMicrophone = SpeechInput.hasAudioInput
    private let speech = SpeechInput()
    private let client = AgentClient(base: URL(string: "http://127.0.0.1:\(AppSettings.shared.servicePort)")!)
    private var events: Task<Void, Never>?
    private var idleGuard: Timer?
    private var heardSpeech = false
    private var dispatched = false
    private var runID: String?
    private var kind = RunKind.own
    private var typedTask = false // the last own task was typed, not spoken
    private var instruction = ""
    /// The own task's last outcome on this page, for the page and its checks: nil until one ends.
    @Published var ownSucceeded: Bool?

    var engineName: String {
        if case .mars = SpeechEngine.preferred(AppSettings.shared) { return String(ui: "Mars Voice") }
        return String(ui: "Apple dictation")
    }

    func start() {
        if !hasMicrophone && tone == .plain && !running {
            detail = String(ui: "Type a task above, or click Try next to any example. Nothing runs until you start.")
        }
        guard events == nil else { return }
        Task { [client] in await client.onboardingSeen() }
        events = Task { [weak self, client] in
            for await event in client.events() {
                guard let self, !Task.isCancelled else { return }
                self.handle(event)
            }
        }
    }

    func stop() {
        events?.cancel()
        events = nil
        if listening { stopListening() }
    }

    func toggleMic() {
        if listening { speech.finishNow(); idleGuard?.invalidate(); return }
        startListening()
    }

    private func startListening() {
        fallback = .none
        heardSpeech = false
        dispatched = false
        listening = true
        set(String(ui: "Listening…"), String(ui: "Speak clearly, then pause or click Stop & send…"), .plain)
        idleGuard?.invalidate()
        idleGuard = Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.listening, !self.heardSpeech else { return }
                self.stopListening()
                self.set(String(ui: "Stopped listening to save credits"),
                         String(ui: "No speech was detected for 12 seconds. Click the mic button when you are ready to speak."), .warn)
            }
        }
        speech.start(
            engine: .preferred(AppSettings.shared),
            vocabulary: Vocabulary.collect(extra: AppSettings.shared.vocabulary),
            onPartial: { [weak self] text in
                guard let self, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                self.heardSpeech = true
                self.set("“\(text)”", String(ui: "Pause or click Stop & send to run this task…"), .plain)
            },
            onUtterance: { [weak self] text in self?.heard(text) },
            onLevel: { [weak self] in self?.level = $0 },
            onEnd: { [weak self] final, error in self?.takeEnded(final, error: error) })
    }

    private func stopListening() {
        idleGuard?.invalidate()
        listening = false
        level = 0
        speech.stop()
    }

    private func heard(_ text: String) {
        let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !said.isEmpty, !dispatched else { return }
        dispatched = true
        heardSpeech = true
        stopListening()
        run(said, kind: .own)
    }

    private func takeEnded(_ final: String?, error: String?) {
        idleGuard?.invalidate()
        listening = false
        level = 0
        guard !dispatched else { return }
        if let error {
            set(String(ui: "Microphone unavailable"), error, .warn)
            fallback = .microphone
            return
        }
        let said = (final ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if said.isEmpty {
            if tone != .warn {
                set(String(ui: "Didn't catch that"), String(ui: "Click the mic button to try again, or click Try next to any example."), .plain)
            }
            return
        }
        run(said, kind: .own)
    }

    /// Runs `task` again as the same kind of task as the run that just failed.
    func retry(_ task: String) { run(task, kind: kind, typed: typedTask) }

    /// Starts `instruction` as a fresh task, unless one from this page is still starting or running.
    /// `typed`: the user typed it here (the service is told which, as from the command bar: HUDModel submit).
    func run(_ instruction: String, kind: RunKind, typed: Bool = false) {
        if listening { stopListening() }
        guard !running else { return }
        self.kind = kind
        typedTask = typed
        self.instruction = instruction
        running = true
        fallback = .none
        set(String(ui: "Running “\(instruction)”"), String(ui: "Planning…"), .working)
        Task {
            switch await client.run(instruction, context: ["input": typed ? "typed" : "dictated"], thread: "new", onboarding: kind == .own) {
            case .started(let id): runID = id
            case .refused:
                running = false
                set(String(ui: "Task could not run"),
                    String(ui: "Allow Screen Recording and Accessibility first: without them OpenSkydive cannot see or click, and no credits are used until then."), .warn)
                fallback = .permissions
            case .unavailable(let why):
                running = false
                set(String(ui: "Could not reach local service"), why, .warn)
                fallback = .retry(instruction)
            }
        }
    }

    private func handle(_ event: AgentEvent) {
        switch event {
        case .step(let id, _, _, let app, let action, let label, _):
            guard runID == nil || id == runID else { return }
            running = true
            set(String(ui: "Working in your Mac apps…"), HUDModel.describe(action: action, app: app, label: label), .working)
        case .final(let id, let ok, let text, let code, _):
            guard runID == nil || id == runID else { return }
            runID = nil
            running = false
            if kind == .own { ownSucceeded = ok }
            if ok {
                succeeded = true
                fallback = .none
                set(kind == .own ? String(ui: "Your own task is done!") : String(ui: "First task completed!"), text.isEmpty ? String(ui: "Done") : text.replacingOccurrences(of: "**", with: ""), .done)
            } else {
                set(String(ui: "Task could not run"), text, .warn)
                switch code {
                case "no_model", "no_plan": fallback = .signIn
                case "permission": fallback = .permissions
                default: fallback = .retry(kind == .own ? instruction : String(ui: "Open Calculator and compute 128 times 36"))
                }
            }
        default: break
        }
    }

    private func set(_ title: String, _ detail: String, _ tone: Tone) {
        self.title = title
        self.detail = detail
        self.tone = tone
    }
}
