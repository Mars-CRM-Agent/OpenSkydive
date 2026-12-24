// The screen board on macOS (docs/screen-board.md): what the planner writes and draws on the user's screen
// with mark_screen items, kept until the user clears it. Like the point marks (PointOverlay), one click-through,
// non-activating panel per display that never takes focus; each item fades in a moment after the one before,
// so a figure builds up as if written. BoardWatch hides the board while its page is not in front and clears it
// when the page scrolls or moves, so nothing is ever drawn over the wrong place.
import AppKit

@MainActor
final class BoardOverlay {
    private(set) var boards: [BoardDrawing] = []
    private var panels: [CGDirectDisplayID: NSPanel] = [:]
    private var tick: Timer?
    private(set) var hidden = false
    /// How far the page scrolled under the board (points): a slight scroll moves the drawings with it (BoardWatch).
    private(set) var offset = CGPoint.zero

    func setOffset(_ value: CGPoint) {
        guard value != offset else { return }
        offset = value
        redraw()
    }

    var isEmpty: Bool { boards.isEmpty }

    /// A mark event's board: shown at once, after the old ones are dropped when `clearFirst`.
    func add(_ board: BoardDrawing, clearFirst: Bool) {
        if clearFirst { boards = [] }
        var b = board
        b.born = Date()
        boards.append(b)
        if boards.count > 12 { boards.removeFirst(boards.count - 12) }
        show()
        // Reveal: about 70 ms per item, then a last frame.
        animate(for: Double(b.items) * 0.07 + 0.35)
    }

    func clear() {
        tick?.invalidate(); tick = nil
        boards = []
        offset = .zero
        for p in panels.values { p.orderOut(nil) }
        panels = [:]
        hidden = false
    }

    /// Out of sight while its page is not in front (the board stays and comes back with it).
    func setHidden(_ value: Bool) {
        guard value != hidden, !boards.isEmpty else { return }
        hidden = value
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = value ? 0.12 : 0.2
            for p in panels.values { p.animator().alphaValue = value ? 0 : 1 }
        }
    }

    private func show() {
        for screen in NSScreen.screens {
            guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID else { continue }
            let panel = panels[id] ?? makePanel(screen)
            panels[id] = panel
            panel.setFrame(screen.frame, display: false)
            panel.alphaValue = hidden ? 0 : 1
            panel.orderFrontRegardless()
        }
        redraw()
    }

    private func makePanel(_ screen: NSScreen) -> NSPanel {
        let p = NSPanel(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        p.ignoresMouseEvents = true
        // Under the point marks and the command bar, over every app window.
        p.level = .floating
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.isReleasedWhenClosed = false
        p.sharingType = .readOnly
        p.contentView = BoardView()
        return p
    }

    private func redraw() {
        let mainH = NSScreen.screens.first?.frame.height ?? 0
        for p in panels.values {
            guard let view = p.contentView as? BoardView else { continue }
            view.origin = CGPoint(x: p.frame.minX - offset.x, y: mainH - p.frame.maxY - offset.y)
            view.boards = boards
            view.needsDisplay = true
        }
    }

    private func animate(for seconds: Double) {
        let until = Date().addingTimeInterval(seconds)
        tick?.invalidate()
        tick = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] t in
            Task { @MainActor in
                self?.redraw()
                if Date() > until { t.invalidate() }
            }
        }
    }
}

/// Draws the boards: strokes over a soft halo, fills, and text blocks in the system font.
final class BoardView: NSView {
    var origin = CGPoint.zero
    var boards: [BoardDrawing] = []
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        let now = Date()
        for b in boards {
            let alpha = { (item: Int) -> CGFloat in CGFloat(max(0, min(1, (now.timeIntervalSince(b.born) - Double(item) * 0.07) / 0.2))) }
            for p in b.paths { stroke(p, alpha: alpha(p.item)) }
            for t in b.texts { write(t, alpha: alpha(t.item)) }
        }
    }

    private func local(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x - origin.x, y: p.y - origin.y) }

    private func stroke(_ p: BoardPath, alpha a: CGFloat) {
        guard a > 0 else { return }
        let path = NSBezierPath()
        path.move(to: local(p.points[0]))
        for q in p.points.dropFirst() { path.line(to: local(q)) }
        guard bounds.insetBy(dx: -40, dy: -40).intersects(path.bounds) else { return }
        path.lineCapStyle = .round; path.lineJoinStyle = .round
        if p.dashed { path.setLineDash([7, 5], count: 2, phase: 0) }
        if let fill = p.fill { path.close(); fill.withAlphaComponent(a).setFill(); path.fill() }
        p.color.boardHalo.withAlphaComponent(0.35 * a).setStroke(); path.lineWidth = p.width + 2.5; path.stroke()
        p.color.withAlphaComponent(a).setStroke(); path.lineWidth = p.width; path.stroke()
    }

    private func write(_ t: BoardText, alpha a: CGFloat) {
        guard a > 0 else { return }
        let shadow = NSShadow()
        shadow.shadowColor = t.color.boardHalo.withAlphaComponent(0.6 * a)
        shadow.shadowBlurRadius = 2.5
        shadow.shadowOffset = .zero
        let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: t.size, weight: .medium),
                                                    .foregroundColor: t.color.withAlphaComponent(a), .shadow: shadow]
        let o = local(t.origin)
        for i in t.lines.indices {
            drawLine(t, i, at: o, attrs: attrs, color: t.color.withAlphaComponent(a), halo: t.color.boardHalo.withAlphaComponent(0.35 * a))
        }
    }
}
