// Steps a panel's animation on every display refresh of the screen it is on: the bar's flights (PanelFlight), the
// agent cursors' arcs (AgentCursor) and the running badge's slide (RunBadge). The window itself moves frame by frame,
// so live glass keeps rendering and a new target can take over from wherever the panel is.
import AppKit

@MainActor
final class PanelTicker: NSObject {
    private var link: CADisplayLink?
    private var tick: ((Double) -> Bool)?
    var isRunning: Bool { link != nil }

    static var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    /// Calls `step` with progress 0…1 on every display refresh of the panel's screen for `duration`, then `done`.
    /// The panel has to be on screen; a run still going is replaced without its `done`.
    func run(on panel: NSPanel, duration: TimeInterval, step: @escaping (Double) -> Void, done: @escaping () -> Void) {
        stop()
        let start = CACurrentMediaTime()
        step(0)
        tick = { now in
            let t = min(1, max(0, (now - start) / duration))
            step(t)
            return t < 1
        }
        let link = panel.displayLink(target: self, selector: #selector(frame(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
        finish = done
        // The display link pauses when the panel leaves every screen; finish on time anyway.
        DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.25) { [weak self] in
            Task { @MainActor in
                guard let self, self.link === link else { return }
                self.frame(link)
            }
        }
    }

    private var finish: (() -> Void)?

    @objc private func frame(_ link: CADisplayLink) {
        guard let tick, !tick(CACurrentMediaTime()) else { return }
        let done = finish
        stop() // before `done`, which may start the next run
        done?()
    }

    /// Ends the run where it is, without its `done`.
    func stop() {
        link?.invalidate()
        link = nil
        tick = nil
        finish = nil
    }
}
