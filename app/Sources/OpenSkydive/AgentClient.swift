// Client for the service's built-in agent loop (src/agent/):
//   POST /agent {instruction, context?, thread?, onboarding?} -> {run_id, thread_id}
//   POST /agent/onboarding {event: "seen"} -> {ok}
//   POST /agent/steer {run_id?, text, context?} -> {run_id}   (a finished run continues as a new run)
//   POST /agent/stop {run_id?}                 GET /events (SSE, one JSON object per `data:` line)
//   POST /agent/intent {text, spoken?} -> {instruction, reason, voice_feedback?}   (is a voice take meant for the agent?)
// Decoding is tolerant: unknown fields are ignored and a step's target may arrive as `point: [x, y]`
// or as `x`/`y`. Screen points use a top-left origin on the main display.
import Foundation

enum AgentEvent {
    case status(runID: String?, state: String, message: String?)
    case step(runID: String?, agentID: String?, agent: String?, app: String?, action: String?, label: String?, point: CGPoint?)
    case text(runID: String?, delta: String)
    /// `code`: "no_model" when signed out with no usable model, "no_plan" when signed in without a trial or plan, "hosted_off" when signed in with the hosted model off and the local model not running, "no_agent" with no decider attached (src/agent/no-agent.js).
    case final(runID: String?, ok: Bool, text: String, code: String? = nil, offerSignIn: Bool = false)
    /// Spoken feedback: the live-video planner's own voice (src/agent/voiceout.js, AgentClient+Speech.swift).
    case voice(VoiceChunk)
    /// What the planner drew on screen (mark_screen, src/point/mark.js): global points, shown for `seconds`; no strokes
    /// is a numbered ring at `point`, else red pen strokes (a box, an arrow, an underline, freehand).
    case mark(runID: String?, point: CGPoint, label: String?, seconds: Double, strokes: [[CGPoint]])
    /// The screen board (mark_screen items, src/point/board-mark.js): a drawing kept until cleared; `clear` wipes the board
    /// first (alone, with no drawing: just wipes it).
    case board(runID: String?, drawing: BoardDrawing?, clear: Bool)
}

/// `refused`: the service will not start it until the user acts; "permission" is a hosted run while the macOS helper
/// lacks Accessibility or Screen Recording (src/agent/permgate.js), refused before any credit is spent.
enum AgentStart { case started(String), unavailable(String), refused(String) }

struct AgentClient {
    let base: URL

    /// `thread` is "new" for a fresh start; nil keeps the server default ("continue").
    /// `onboarding` marks the onboarding page's own task, so the service logs its start and end (docs/usage-log.md).
    func run(_ instruction: String, context: [String: Any]? = nil, thread: String? = nil, onboarding: Bool = false) async -> AgentStart {
        var body: [String: Any] = ["instruction": instruction]
        if let context { body["context"] = context }
        if let thread { body["thread"] = thread }
        if onboarding { body["onboarding"] = "own" }
        // Voice feedback on: outside live video the service speaks the run's lines with Gemini TTS (src/agent/tts.js).
        body["speak"] = await MainActor.run { AppSettings.shared.speakReplies }
        body["ui_lang"] = await MainActor.run { AppLanguage.running }
        do {
            let (status, json) = try await post("agent", body)
            if status == 404 { return .unavailable(String(ui: "the agent loop is not in this service yet")) }
            if status == 409, let code = json["code"] as? String { return .refused(code) }
            guard (200..<300).contains(status) else { return .unavailable("HTTP \(status)") }
            return .started((json["run_id"] ?? json["id"]) as? String ?? "run")
        } catch {
            return .unavailable(error.localizedDescription)
        }
    }

    /// Tells the service the onboarding first-task page was shown; it keeps that only while the usage log is on. The app
    /// may have just started its service (opened straight on this page), so it tries for about 30 s until it answers.
    func onboardingSeen() async {
        for _ in 0..<15 {
            // Kept, or refused for good (4xx): either way not worth repeating.
            if let r = try? await post("agent/onboarding", ["event": "seen"], timeout: 3), (200..<500).contains(r.0) { return }
            try? await Task.sleep(for: .seconds(2))
        }
    }

    /// Joins a running run's inbox, or continues a finished one as a new run on the same thread.
    /// Returns the run that now carries the text, or nil when the service does not know the run.
    @discardableResult
    func steer(_ runID: String?, _ text: String, context: [String: Any]? = nil) async -> String? {
        var body: [String: Any] = ["text": text]
        if let runID { body["run_id"] = runID }
        if let context { body["context"] = context }
        body["ui_lang"] = await MainActor.run { AppLanguage.running }
        guard let (status, json) = try? await post("agent/steer", body), (200..<300).contains(status) else { return nil }
        return json["run_id"] as? String
    }

    /// Is a voice take meant for the agent? nil while the service is unreachable (the caller waits and
    /// asks again); a service without the check (an older one) or a refusal counts it as an instruction.
    /// With `rewrite`, `text` is the take cleaned up against `vocabulary` (nil from an older service).
    /// `spoken`: what spoken feedback said lately, so its echo is left out; `commandsOnly`: only the voice-command
    /// check, no model. `feedback`: the take was "别说话了" (false) or "打开语音反馈" (true). `exit`: the take was "退出" /
    /// "stop" ("voice": end voice and collapse the bar) or "quit OpenSkydive" ("app").
    func intent(_ text: String, rewrite: Bool = false, vocabulary: [String] = [], spoken: [String] = [], quietMs: Int? = nil, commandsOnly: Bool = false, ptt: Bool = false, probe: Bool = false,
                timeout: TimeInterval = 10) async -> (instruction: Bool, reason: String, text: String?, feedback: Bool?, exit: String?, onlyEcho: Bool)? {
        var body: [String: Any] = ["text": text, "rewrite": rewrite, "vocabulary": vocabulary]
        if !spoken.isEmpty { body["spoken"] = spoken }
        // How long the voice was silent when the take began; sent even when the app no longer keeps the line (5 s): the
        // service checks its own lines of the last 10 s, and Mars Voice sends a take some seconds after the pause.
        if let quietMs { body["voice_quiet_ms"] = quietMs }
        if commandsOnly { body["commands_only"] = true }
        if probe { body["probe"] = true } // mid-take text: only the exit word list, no side effects
        if ptt { body["ptt"] = true } // push-to-talk: the service skips the rewrite when nothing may be misheard
        guard let (status, json) = try? await post("agent/intent", body, timeout: timeout) else { return nil }
        guard (200..<300).contains(status), let instruction = json["instruction"] as? Bool else { return (true, "HTTP \(status)", nil, nil, nil, false) }
        // onlyEcho: nothing in the take was the user's (the computer's own voice): never sent, whichever way it was heard.
        return (instruction, json["reason"] as? String ?? "", json["text"] as? String, json["voice_feedback"] as? Bool, json["exit"] as? String,
                !instruction && json["by"] as? String == "echo")
    }

    /// Stop's answer: the service answers once the run ended, at most 5 s (src/agent/stopwait.js); a 404 means it has
    /// no such run, so nothing is left running; an older service answers `stopped` at once.
    enum StopReply { case ended, running, failed(String) }

    func stop(_ runID: String?) async -> StopReply {
        do {
            let (status, json) = try await post("agent/stop", runID.map { ["run_id": $0] } ?? [:], timeout: 8)
            if status == 404 { return .ended }
            guard (200..<300).contains(status) else { return .failed("HTTP \(status)") }
            return json["stopped"] as? Bool == false ? .running : .ended
        } catch {
            return .failed(error.localizedDescription)
        }
    }

    func post(_ path: String, _ body: [String: Any], timeout: TimeInterval = 10) async throws -> (Int, [String: Any]) {
        var req = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: timeout)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        return ((resp as? HTTPURLResponse)?.statusCode ?? 0, json)
    }

    /// Follows GET /events for as long as the task lives, reconnecting after errors or a 404.
    func events() -> AsyncStream<AgentEvent> {
        AsyncStream { continuation in
            let task = Task {
                var lastEventID: String?
                while !Task.isCancelled {
                    do {
                        var req = URLRequest(url: base.appendingPathComponent("events"))
                        req.timeoutInterval = 3600
                        req.setValue("text/event-stream", forHTTPHeaderField: "accept")
                        if let lastEventID, !lastEventID.isEmpty { req.setValue(lastEventID, forHTTPHeaderField: "Last-Event-ID") }
                        let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                        if (resp as? HTTPURLResponse)?.statusCode == 200 {
                            for try await line in bytes.lines {
                                if line.hasPrefix("id:") { lastEventID = line.dropFirst(3).trimmingCharacters(in: .whitespaces); continue }
                                guard line.hasPrefix("data:") else { continue }
                                let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                                for e in Self.decodeAll(payload) { continuation.yield(e) }
                            }
                        }
                    } catch {}
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    static func decode(_ payload: String) -> AgentEvent? {
        guard let data = payload.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = o["type"] as? String else { return nil }
        let run = (o["run_id"] ?? o["run"]) as? String
        switch type {
        case "status":
            return .status(runID: run, state: (o["state"] ?? o["status"]) as? String ?? "", message: o["message"] as? String)
        case "step":
            let agent = (o["agent"] ?? o["client"]) as? String
            let agentID = (o["agent_id"] as? String) ?? agent ?? run
            return .step(runID: run, agentID: agentID, agent: agent, app: o["app"] as? String,
                         action: (o["action"] ?? o["tool"]) as? String,
                         label: (o["label"] ?? o["description"]) as? String, point: point(o))
        case "task":
            // A task the service started beside the bar's own (src/agent/sched.js): its row in the task list before its first step.
            guard o["beside"] is String, let id = o["agent_id"] as? String else { return nil }
            return .step(runID: run, agentID: id, agent: o["agent"] as? String, app: nil, action: "starting", label: o["instruction"] as? String, point: nil)
        case "text", "delta":
            return .text(runID: run, delta: (o["delta"] ?? o["text"]) as? String ?? "")
        case "mark" where o["shape"] as? String == "board":
            // GET /events replays recent events to a new connection: a board drawn before this app connected belongs
            // to a page that may have moved since, so only a fresh one (the service stamps t in ms) is drawn.
            if let t = o["t"] as? Double, Date().timeIntervalSince1970 - t / 1000 > 15 { return nil }
            let drawing = (o["board"] as? [String: Any]).flatMap(BoardDrawing.init(json:))
            let clear = o["clear"] as? Bool ?? false
            return drawing == nil && !clear ? nil : .board(runID: run, drawing: drawing, clear: clear)
        case "mark":
            guard let p = point(o) else { return nil }
            let strokes = (o["strokes"] as? [[[Double]]] ?? []).map { $0.compactMap { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil } }.filter { $0.count >= 2 }
            return .mark(runID: run, point: p, label: o["label"] as? String, seconds: (o["seconds"] as? Double) ?? 6, strokes: strokes)
        case "final", "done", "answer":
            // code "no_model": signed out with no usable model; "no_plan": signed in without a trial or plan;
            // "hosted_off": signed in, hosted model off, local model not running (issue #332); "no_agent": no decider
            // attached (src/agent/no-agent.js). Shown in UI language.
            // A run refused in a browser left off (issue #65) names it: code "browser_off:<id>" (BrowserControl.names).
            let code = ((o["browser_off"] as? [String: Any])?["id"] as? String).map { "browser_off:\($0)" } ?? o["code"] as? String
            let text = code == "no_model"
                ? String(ui: "Sign in to use the default model, Mars-2.0 Flare. New accounts get free credits. Or add your own model under Settings › Model.")
                : code == "free_used"
                ? String(ui: "You have used the free credits for trying OpenSkydive without an account. Sign in to get the free trial: 2,000 credits for 30 days.")
                : code == "no_plan"
                ? String(ui: "Your account has no active plan, so the hosted model is off. Choose a plan under Settings › Account, or add a model under Settings › Model.")
                : code == "hosted_off"
                ? String(ui: "The hosted model is off and the local model is not running. Pick a Mars model in the Agent menu.")
                : code == "no_agent"
                ? String(ui: "No agent is connected to the command bar. Connect one over MCP (for Claude Code: openskydive claude), or switch to Auto or Built-in planner in the Agent menu.")
                : (o["text"] ?? o["answer"]) as? String ?? ""
            let ok = o["ok"] as? Bool ?? true
            let billing = o["billing"] as? [String: Any]
            AppLanguage.lastAnswer = o["lang"] as? String
            return AppLanguage.answering(o["lang"] as? String) { finalEvent(o, run: run, code: code, text: text, ok: ok, billing: billing) }
        default:
            return nil
        }
    }

    /// The final event; its card sentences are built in the language of the run's words (the event's `lang`).
    private static func finalEvent(_ o: [String: Any], run: String?, code: String?, text: String, ok: Bool, billing: [String: Any]?) -> AgentEvent {
        // A code's own sentence stays as it is, with what the task cost after it (issue #43).
        let said = ["no_model", "no_plan", "hosted_off", "no_agent"].contains(code ?? "")
            ? ([text] + (billing.map { CloudFallbackText.credits($0, before: true) } ?? [])).joined(separator: " ")
            : CloudFallbackText.wrap(text, ok: ok, fallback: o["fallback"] as? [String: Any], billing: billing)
        let offerSignIn = (billing?["refund"] as? String) == "sign_in"
        return .final(runID: run, ok: ok, text: said, code: code, offerSignIn: offerSignIn)
    }

    private static func point(_ o: [String: Any]) -> CGPoint? {
        if let p = o["point"] as? [Double], p.count == 2 { return CGPoint(x: p[0], y: p[1]) }
        if let x = o["x"] as? Double, let y = o["y"] as? Double { return CGPoint(x: x, y: y) }
        if let t = o["target"] as? [String: Any] { return point(t) }
        // No target point (an element click): the centre of the window it acts in.
        if let f = o["window_frame"] as? [String: Double], let x = f["x"], let y = f["y"], let w = f["width"], let h = f["height"] {
            return CGPoint(x: x + w / 2, y: y + h / 2)
        }
        return nil
    }
}

extension AgentEvent {
    var runID: String? {
        switch self {
        case .status(let r, _, _), .step(let r, _, _, _, _, _, _), .text(let r, _), .final(let r, _, _, _, _), .mark(let r, _, _, _, _), .board(let r, _, _): return r
        case .voice(let v): return v.runID
        }
    }
}
