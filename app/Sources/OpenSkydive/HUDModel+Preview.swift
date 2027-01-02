// Previews for scripted screenshots: listening and running states with no audio and no service call.
import AppKit

extension HUDModel {
    /// `--show listening` (the words being heard), `listening-empty` (the prompt and the language) or `listening-flow`
    /// (a take from start to end, HUDModel+PreviewFlow). `--preview-level <0…1>` holds the mic level the glow follows.
    func previewListening(_ state: String = "listening") {
        if state == "listening-flow" { return startListeningFlow() }
        isListening = true
        text = state == "listening-empty" ? "" : String(ui: "Open Calculator and add 12 and 44")
        levels = [0.35, 0.8, 0.55, 0.95, Self.launchValue("--preview-level").flatMap { Double($0) }.map { CGFloat($0) } ?? 0.45]
    }

    func previewRunning() {
        phase = .running
        activity = String(ui: "Clicking “+” in Calculator")
        onStep?("preview-claude", "Claude Code", nil, activity, true)
        // A moment later the agent acts lower right on the screen: the output card follows its cursor there.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            guard let self, let f = NSScreen.screens.first?.frame else { return }
            self.onStep?("preview-claude", "Claude Code", CGPoint(x: f.midX + 120, y: f.height * 0.55), self.activity, true)
        }
    }

    /// Two other agents acting on the Mac while the bar is idle: the task list under the status row.
    func previewTasks() {
        onStep?("mcp:claude-code", Self.displayAgent("claude-code"), nil,
                Self.describe(action: "type", app: "com.apple.Notes", label: "Milk, eggs, oats"), false)
        // A moment later, as a second agent joins.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.onStep?("mcp:codex", Self.displayAgent("codex"), nil,
                          Self.describe(action: "click", app: "com.apple.calculator", label: "+"), false)
        }
    }

    /// The bar's own run with two tasks beside it (SideTasks.swift): one acting, one that could not finish.
    func previewSideTasks() {
        previewRunning()
        let agent = Self.launchValue("--preview-agent") ?? "Mars-2.0 Flare"
        onStep?("planner:p@2", "\(agent) 2", nil, Self.describe(action: "type", app: "Excel", label: String(ui: "Milk, eggs, oats")), false)
        onStep?("planner:p@3", "\(agent) 3", nil, Self.describe(action: "click", app: "Word", label: String(ui: "Save")), false)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.onSideEnded?("planner:p@3", false, String(ui: "Could not find the file to save"))
        }
    }

    /// A failed run (or voice error) with its output card, as the user sees one.
    func previewFailed() {
        // `--preview-result <text>`: a task that could not finish (its credits line and details), to check the card's spacing.
        let line = Self.launchValue("--preview-result") ?? String(ui: "Doubao voice needs an App ID and Access Token in Settings")
        phase = .failed(line)
        activity = line
    }
}

extension HUDModel {
    /// The other bar states for scripted screenshots (`--show typing|steer|stopped|finished|output|thinking|nomodel|consent`).
    func preview(_ state: String) {
        let task = String(ui: "Open Calculator and add 12 and 44")
        switch state {
        case "typing":
            text = task
        case "steer":
            previewRunning()
            text = String(ui: "Also add 7")
        case "thinking":
            // Voice mode during a run: the bar steps aside and RunBadge's capsule shows the run and what is heard.
            previewRunning()
            previewListening()
            text = String(ui: "Also add 7")
            onRunStarted?()
        case "stopped":
            previewThread(lastRun: "preview-run", transcript: [String(ui: "Planning…"), String(ui: "Stopped")])
        case "finished", "output":
            previewThread(lastRun: "preview-run", transcript: [String(ui: "Planning…"),
                String(ui: "Clicking “+” in Calculator"), String(ui: "12 + 44 = 56")])
            phase = .finished(true)
            // `--preview-result <text>`: a long or CJK result, to check that the closed card wraps inside its glass.
            activity = Self.launchValue("--preview-result") ?? String(ui: "12 + 44 = 56")
            recall.record(activity, ok: true) // `--then` checks of "say that again" find it
            outputOpen = state == "output"
        case "permission":
            // A hosted run refused for missing approvals (permgate.js): the card offers Allow.
            activity = String(ui: "Allow Screen Recording and Accessibility first: without them OpenSkydive cannot see or click, and no credits are used until then.")
            phase = .failed(activity)
            offersPermissions = true
        case "consent":
            // A payment held for the user's answer (ConsentBar); `--preview-result <text>` sets the question.
            phase = .running
            consent = PaymentConsent(id: "preview", runID: nil, text: Self.launchValue("--preview-result")
                ?? String(ui: "Pay ¥99 to Blue Hill Coffee. Do you agree?"))
        case "consent-buttons":
            // The same question once spoken answers are off for it (the service could not judge other words).
            phase = .running
            consent = PaymentConsent(id: "preview", runID: nil, text: Self.launchValue("--preview-result")
                ?? String(ui: "Pay ¥99 to Blue Hill Coffee. Do you agree?"), buttonsOnly: true)
        case "consent-step":
            // The amount step after a spoken yes (ConsentStep.swift); `--preview-result <retry>` shows its hint for
            // "different", "unclear" or "click".
            phase = .running
            consent = PaymentConsent(id: "preview", runID: nil, text: String(ui: "Pay ¥99 to Blue Hill Coffee. Do you agree?"),
                                     step: AmountStep(amount: "¥99", voice: true, until: Date().addingTimeInterval(8), retry: Self.launchValue("--preview-result")))
        case "fallback":
            // The line after Apple speech heard no words and a local model took over; `--preview-result <model name>`
            // checks that the widest name still fits (default Qwen3-ASR, the widest built-in first word).
            previewListening()
            text = ""
            let name = Self.launchValue("--preview-result") ?? "Qwen3-ASR"
            let short = String(name.split(separator: " ").first ?? Substring(name))
            listeningLanguage = String(ui: "\(short) now · say again")
        case "nomodel":
            // Signed out with no model (code no_model): the card offers Sign in.
            let line = String(ui: "Sign in to use the default model, Mars-2.0 Flare. New accounts get free credits. Or add your own model under Settings › Model.")
            phase = .failed(line)
            activity = line
            offersSignIn = true
        default: break
        }
    }

    static func launchValue(_ name: String) -> String? {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
        return args[i + 1]
    }
}
