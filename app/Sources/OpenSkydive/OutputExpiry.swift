// A finished or failed run's result card goes by itself (issue #41): after AppSettings.messageSeconds (20 s by
// default, 2–60 s; a recalled reply stays at least ReplyRecall.holdSeconds) it fades out and the output is dismissed, as its close button does. The pointer over the card
// pauses the countdown; once it leaves the countdown starts again from the full time. A card that asks the user
// to act (Sign in, Allow), a queued instruction, an opened transcript and a card clicked into to copy text stay.
import AppKit

@MainActor
final class OutputExpiry {
    static let range = 2...60
    /// Long enough to notice a card that appeared away from where the user looked, then read two lines of it.
    static let standard = 20
    static func clamp(_ seconds: Int) -> Int { min(max(seconds, range.lowerBound), range.upperBound) }

    private let model: HUDModel
    private let settings: AppSettings
    private let panel: NSPanel
    /// The transparent room around the card inside the panel: the pointer there is not over the card.
    private let margin: () -> CGFloat
    private var timer: Timer?
    /// When the current countdown started; nil while the card is held (hovered or waiting on the user).
    private var since: Date?
    /// Bumped by each arm and disarm, so a fade that a new output interrupted does not dismiss it.
    private var generation = 0
    private static let fade: TimeInterval = 0.4

    init(model: HUDModel, settings: AppSettings, panel: NSPanel, margin: @escaping () -> CGFloat) {
        self.model = model
        self.settings = settings
        self.panel = panel
        self.margin = margin
    }

    /// The card has just appeared: its countdown starts.
    func arm() {
        disarm()
        since = Date()
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    /// The card went (closed, a new run, expired): no countdown, full opacity for the next one.
    func disarm() {
        generation += 1
        timer?.invalidate()
        timer = nil
        since = nil
        panel.alphaValue = 1
    }

    /// The output waits on the user and must not go by itself.
    private var held: Bool {
        switch model.phase {
        case .finished, .failed: break
        default: return true // queued waits for the service; running and idle have no result card
        }
        return model.offersSignIn || model.offersPermissions || model.offersVoiceSettings || model.offersBrowser != nil || model.outputOpen || panel.isKeyWindow
    }

    private var hovered: Bool {
        panel.frame.insetBy(dx: margin(), dy: margin()).contains(NSEvent.mouseLocation)
    }

    private func tick() {
        guard panel.isVisible else { return disarm() }
        if held || hovered { since = nil; return }
        guard let start = since else { since = Date(); return }
        // Read each tick: a new value from Settings applies to the card already on screen.
        guard Date().timeIntervalSince(start) >= TimeInterval(seconds) else { return }
        expire()
    }

    /// The setting, or longer for a reply the user asked to see again.
    private var seconds: Int { max(settings.messageSeconds, model.recall.hold) }

    private func expire() {
        timer?.invalidate()
        timer = nil
        let run = generation
        NSLog("OpenSkydive: result card fades after \(seconds) s")
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = Self.fade
            panel.animator().alphaValue = 0
        }, completionHandler: { [weak self] in
            Task { @MainActor in
                guard let self, self.generation == run else { return }
                self.model.dismissOutput(expired: true)
            }
        })
    }
}
