// The command bar's place: moving it on request, resetting it and locking it (issue #147). A drag is the other
// way to move it (HUDController.noteMove). Settings and the agents' place_bar tool change the same two values:
// AppSettings.barLocked and the corner HUDPlacement keeps. A result card under the bar follows every move and resize.
import AppKit
import Combine

extension HUDController {
    func watchPlace() {
        HUDPlacement.move = { [weak self] in self?.place($0) }
        // @Published sinks run before the property changes, so they pass the new value on.
        lockSub = settings.$barLocked.removeDuplicates().sink { [weak self] locked in
            Task { @MainActor in self?.lock(locked) }
        }
        // A drag, a new scale, task rows or the credits strip: the card keeps its gap under the bar's last row.
        for name in [NSWindow.didMoveNotification, NSWindow.didResizeNotification] {
            NotificationCenter.default.addObserver(forName: name, object: panel, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.barMoved() }
            }
        }
    }

    /// Without animation: a drag sends a move per mouse event. Moves while the bar is away or flying to or from
    /// the Dock are left to show() and hide(), which place the card once the bar is where it ends up.
    private func barMoved() {
        guard panel.isVisible, !flight.isFlying else { return }
        output.barChanged(animated: false)
    }

    /// The bar's frame for the card under it, without an open menu's extra room (the menu draws over the card
    /// while it is open); with the bar away, where it would open.
    func cardBarFrame() -> NSRect {
        let size = panelSize(expanded: false)
        guard panel.isVisible else { return HUDPlacement.frame(for: size) }
        return NSRect(x: panel.frame.midX - size.width / 2, y: panel.frame.maxY - size.height, width: size.width, height: size.height)
    }

    /// Locked: a drag no longer moves the bar; clicks, typing and the voice key are untouched. A bar that was never
    /// moved is kept where it is now, instead of opening on whichever screen the pointer is on.
    private func lock(_ locked: Bool) {
        panel.isMovableByWindowBackground = !locked
        if locked, HUDPlacement.saved == nil { HUDPlacement.save(topLeft: barCorner()) }
    }

    /// Moves the bar on the screen it is on, also while it is locked or put away (its mark and result card follow).
    func place(_ move: BarMove) {
        let size = panelSize(expanded: false)
        let from = barCorner()
        guard let screen = HUDPlacement.screen(overlapping: HUDPlacement.rect(from, size)) ?? NSScreen.main else { return }
        let corner = move.corner(from: from, size: size, in: screen.visibleFrame)
        if move == .to("default"), !settings.barLocked { HUDPlacement.forget() } else { HUDPlacement.save(topLeft: corner) }
        if panel.isVisible {
            // An open menu makes the panel wider around the bar and longer below it.
            let f = HUDPlacement.rect(NSPoint(x: corner.x - (panel.frame.width - size.width) / 2, y: corner.y), panel.frame.size)
            placedTopLeft = NSPoint(x: f.minX, y: f.maxY) // so noteMove does not take this move for a drag
            panel.setFrame(f, display: true)
        } else {
            placedTopLeft = corner
        }
        badge.moved()
        output.barChanged()
    }

    /// The top-left corner of the bar, without an open menu's extra width: where it shows, last showed or would open.
    private func barCorner() -> NSPoint {
        let size = panelSize(expanded: false)
        if panel.isVisible { return NSPoint(x: panel.frame.midX - size.width / 2, y: panel.frame.maxY) }
        if HUDPlacement.saved == nil, let placedTopLeft { return placedTopLeft }
        let f = HUDPlacement.frame(for: size)
        return NSPoint(x: f.minX, y: f.maxY)
    }
}
