// Keeps the screen board with its page (docs/screen-board.md; founder 2026-12-23: hide while another window is
// in front, clear when the page scrolls or moves, and say so in the bar). Every quarter second it reads the window
// list (no permission needed): the board shows only while its anchor window is the frontmost ordinary window, and
// a frame that moved by more than a few points clears it. Global monitors only observe (nothing is consumed):
// scrolling over the page clears the board once the net scroll passes `scrollLimit` points, so a slight touch of
// the trackpad does not; paging keys (Page Up/Down, Home, End, Space) clear it while the page is in front; Esc
// clears it anywhere. A board with no anchor (screen coordinates from an MCP agent) stays until cleared.
import AppKit

@MainActor
final class BoardWatch {
    enum Reason { case user, scrolled, moved }

    /// Net scroll, in points, that clears the board (measured 2026-12-23, docs/screen-board.md).
    static let scrollLimit: CGFloat = 12
    /// Frame change, in points, that counts as a move.
    static let moveLimit: CGFloat = 4

    private let overlay: BoardOverlay
    private let onClear: (Reason) -> Void
    private var timer: Timer?
    private var monitors: [Any] = []
    private var net = CGPoint.zero

    init(overlay: BoardOverlay, onClear: @escaping (Reason) -> Void) {
        self.overlay = overlay
        self.onClear = onClear
    }

    /// A board was added: start watching (again) from its page as it is now.
    func start() {
        net = .zero
        overlay.setOffset(.zero)
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in Task { @MainActor in self?.check() } }
        monitors.append(NSEvent.addGlobalMonitorForEvents(matching: [.scrollWheel]) { [weak self] e in
            let precise = e.hasPreciseScrollingDeltas
            let d = CGPoint(x: e.scrollingDeltaX * (precise ? 1 : 10), y: e.scrollingDeltaY * (precise ? 1 : 10))
            let at = NSEvent.mouseLocation
            Task { @MainActor in self?.scrolled(d, at: at) }
        } as Any)
        monitors.append(NSEvent.addGlobalMonitorForEvents(matching: [.keyDown]) { [weak self] e in
            let code = e.keyCode
            Task { @MainActor in self?.key(code) }
        } as Any)
    }

    func stop() {
        timer?.invalidate(); timer = nil
        for m in monitors { NSEvent.removeMonitor(m) }
        monitors = []
        net = .zero
    }

    /// The anchor of the newest board that has one.
    private var anchor: BoardAnchor? { overlay.boards.last(where: { $0.anchor != nil })?.anchor }

    private func clear(_ reason: Reason) {
        overlay.clear()
        stop()
        onClear(reason)
    }

    private func check() {
        guard !overlay.isEmpty else { stop(); return }
        guard let anchor else { overlay.setHidden(false); return }
        let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
        let me = ProcessInfo.processInfo.processIdentifier
        let front = list.first { w in
            (w[kCGWindowLayer as String] as? Int) == 0 && (w[kCGWindowOwnerPID as String] as? Int32) != me && frame(w).width > 120 && frame(w).height > 120
        }
        guard let mine = list.first(where: { ($0[kCGWindowNumber as String] as? Int).map(CGWindowID.init) == anchor.window }) else {
            overlay.setHidden(true) // minimised, on another Space or closed: back if it returns where it was
            return
        }
        let f = frame(mine)
        if abs(f.minX - anchor.frame.minX) > Self.moveLimit || abs(f.minY - anchor.frame.minY) > Self.moveLimit ||
            abs(f.width - anchor.frame.width) > Self.moveLimit || abs(f.height - anchor.frame.height) > Self.moveLimit {
            clear(.moved)
            return
        }
        overlay.setHidden((front?[kCGWindowNumber as String] as? Int).map(CGWindowID.init) != anchor.window)
    }

    private func frame(_ w: [String: Any]) -> CGRect {
        guard let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b) else { return .zero }
        return r
    }

    private func scrolled(_ d: CGPoint, at bottomLeft: CGPoint) {
        guard let anchor, !overlay.hidden else { return }
        let mainH = NSScreen.screens.first?.frame.height ?? 0
        guard anchor.frame.contains(CGPoint(x: bottomLeft.x, y: mainH - bottomLeft.y)) else { return }
        net.x += d.x; net.y += d.y
        // A slight scroll moves the drawings with the page (the deltas are the content's own movement); past the
        // limit the page may have moved by more than the deltas say (smooth scrolling, a page jump), so it clears.
        if hypot(net.x, net.y) > Self.scrollLimit { clear(.scrolled) } else { overlay.setOffset(net) }
    }

    private func key(_ code: UInt16) {
        if code == 53 { clear(.user); return } // Esc
        guard anchor != nil, !overlay.hidden else { return }
        // Page Up, Page Down, Home, End, Space scroll a page; arrows a line.
        if [116, 121, 115, 119, 49].contains(code) { clear(.scrolled) }
        else if code == 125 || code == 126 { net.y += code == 125 ? -40 : 40; if abs(net.y) > Self.scrollLimit { clear(.scrolled) } }
    }
}
