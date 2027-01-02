// One agent's cursor: a click-through panel whose pointer tip flies to each place its agent acts at (CursorPath).
// CursorCompanion makes, sends off and ends them.
import AppKit
import SwiftUI

private final class CursorPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class AgentCursor {
    private let panel: CursorPanel
    private let state: AgentCursorState
    private let slot: Int
    private let ticker = PanelTicker()
    let tint: CursorTint
    var onDismiss: () -> Void = {}
    private var hideWork: DispatchWorkItem?
    private var cleanupWork: DispatchWorkItem?
    /// Where the tip is, and where it is going (AppKit coordinates).
    private var tip = NSPoint.zero
    private var target: NSPoint?
    /// On its first flight, out of the badge; a step that comes meanwhile waits for the landing.
    private var departing = false
    private var followUp: NSPoint?

    static let glyphSize = NSSize(width: 210, height: 64)
    /// Transparent margin around the glyph so the coloured bottom glow and blur fade-out never clip.
    static let pad: CGFloat = 32
    static let size = NSSize(width: glyphSize.width + pad * 2, height: glyphSize.height + pad * 2)
    /// Pointer tip offset from the panel's top-left corner (matches AgentCursorView layout).
    static let tipOffset = CGPoint(x: pad + 9, y: pad + 9)
    static let disappearDuration: Double = 0.42

    init(agent: String, tint: CursorTint, slot: Int) {
        self.tint = tint
        let seed = Double(slot) * 1.73 + Double(abs(agent.hashValue % 100)) * 0.0628
        let state = AgentCursorState(agent: agent, accent: tint.color, phaseSeed: seed)
        state.fill = tint.gradient == nil ? nil : tint.fill
        self.state = state
        self.slot = slot
        panel = CursorPanel(contentRect: NSRect(origin: .zero, size: Self.size),
                            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.ignoresMouseEvents = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.contentView = NSHostingView(rootView: LocalizedRoot { AgentCursorView(state: state) })
    }

    /// Leaves the running badge: the badge's own pointer, in this cursor's colour and with no name yet, flies to
    /// `first` and becomes the agent's cursor there.
    func depart(from launch: CursorLaunch, to first: NSPoint) {
        tip = launch.tip
        target = first
        departing = true
        state.launchScale = launch.scale
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) { state.presence = .visible }
        place()
        panel.animationBehavior = .none // it is the badge's pointer taking off: no system fade-in
        panel.orderFrontRegardless()
        glide(launch: true)
    }

    /// Goes to `point`; nil stays where it is, and a new cursor then appears beside the user's pointer.
    func follow(agent: String, point: NSPoint?) {
        if state.agent != agent { state.agent = agent }
        if departing { followUp = point ?? followUp; return }
        guard panel.isVisible else {
            let m = NSEvent.mouseLocation, step = CGFloat(slot % 4)
            tip = point ?? NSPoint(x: m.x + 36 + step * 24, y: m.y - 36 - step * 28)
            target = tip
            place()
            panel.orderFrontRegardless()
            // Commit the initial blurred/hidden frame first so SwiftUI animates the appear transition.
            panel.layoutIfNeeded()
            DispatchQueue.main.async { [weak self] in
                guard let self, self.state.presence == .hidden else { return }
                self.state.presence = .visible
            }
            return
        }
        if state.presence != .visible { state.presence = .visible }
        panel.orderFrontRegardless()
        if let point, point != target {
            target = point
            glide(launch: false)
        }
    }

    private func glide(launch: Bool) {
        guard let target else { return }
        let screen = NSScreen.screens.first { $0.frame.contains(tip) } ?? NSScreen.main
        let path = CursorPath(from: tip, to: target, launch: launch, top: screen?.visibleFrame.maxY ?? tip.y)
        guard path.duration > 0, !PanelTicker.reduceMotion else { return arrive(at: target) }
        ticker.run(on: panel, duration: path.duration, step: { [weak self] t in
            self?.tip = path.point(at: t)
            self?.place()
        }, done: { [weak self] in self?.arrive(at: target) })
    }

    private func arrive(at end: NSPoint) {
        ticker.stop()
        tip = end
        place()
        guard departing else { return }
        departing = false
        state.launchScale = nil
        if let next = followUp, next != end {
            target = next
            glide(launch: false)
        }
        followUp = nil
    }

    private func place() {
        panel.setFrame(NSRect(origin: NSPoint(x: tip.x - Self.tipOffset.x, y: tip.y - Self.size.height + Self.tipOffset.y),
                              size: Self.size), display: true)
    }

    func dismiss(after seconds: Double) {
        hideWork?.cancel()
        cleanupWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.vanish() }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    /// Fades out from where it is. The pending work keeps a cursor its owner has let go of until the fade is over.
    func vanish() {
        hideWork?.cancel()
        cleanupWork?.cancel()
        ticker.stop()
        state.presence = .disappearing
        let finish = DispatchWorkItem { [self] in
            guard state.presence == .disappearing else { return }
            panel.orderOut(nil)
            onDismiss()
        }
        cleanupWork = finish
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.disappearDuration + 0.04, execute: finish)
    }
}

