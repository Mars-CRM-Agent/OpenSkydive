// Live point marks (docs/point-shots.md): while the bar listens, each point shot shows on screen the
// moment its raw capture is on disk (the service answers POST /point early), so the ring is never in
// its own shot. A numbered red ring pops in where the pointer was, and a bubble beside the newest ring
// shows the words as they are heard; earlier bubbles keep the words heard until the next ring, the
// same words the service draws into each saved shot at the end of the take. One click-through,
// non-activating panel per display; it never takes focus, and PointerContext skips windows that
// ignore the mouse, so the marks are never mistaken for what the user points at.
import AppKit

@MainActor
final class PointOverlay {
    /// `strokes`: pen polylines (global points) drawn instead of the numbered ring (mark_screen shapes and freehand).
    struct Mark { let n: Int; let at: CGPoint; var words: String; let born: Date; var strokes: [[CGPoint]] = [] }

    private var marks: [Mark] = []
    private var panels: [CGDirectDisplayID: NSPanel] = [:]
    private var tick: Timer?
    private var fadeTask: Task<Void, Never>?

    /// Rings on screen now.
    var count: Int { marks.count }

    /// A shot was taken at `at` (global points, top-left origin on the main display).
    func add(_ n: Int, at: CGPoint, words: String, strokes: [[CGPoint]] = []) {
        fadeTask?.cancel()
        marks.append(Mark(n: n, at: at, words: words, born: Date(), strokes: strokes))
        show()
        animate(for: 0.35)
    }

    /// What is heard so far: the newest ring's bubble follows it.
    func heard(_ words: String) {
        guard !marks.isEmpty, marks[marks.count - 1].words != words else { return }
        marks[marks.count - 1].words = words
        redraw()
    }

    /// The take ended: the marks stay a moment, then fade out.
    func finish(after seconds: Double = 3) {
        guard !marks.isEmpty else { return }
        fadeTask?.cancel()
        fadeTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            guard let self, !Task.isCancelled else { return }
            NSAnimationContext.runAnimationGroup({ ctx in
                ctx.duration = 0.4
                for p in self.panels.values { p.animator().alphaValue = 0 }
            }, completionHandler: { Task { @MainActor in self.clear() } })
        }
    }

    func clear() {
        fadeTask?.cancel()
        tick?.invalidate(); tick = nil
        marks = []
        for p in panels.values { p.orderOut(nil) }
        panels = [:]
    }

    private func show() {
        for screen in NSScreen.screens {
            guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID else { continue }
            let panel = panels[id] ?? makePanel(screen)
            panels[id] = panel
            panel.setFrame(screen.frame, display: false)
            panel.alphaValue = 1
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
        p.level = .screenSaver
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.isReleasedWhenClosed = false
        p.contentView = PointOverlayView()
        return p
    }

    private func redraw() {
        let mainH = NSScreen.screens.first?.frame.height ?? 0
        for p in panels.values {
            guard let view = p.contentView as? PointOverlayView else { continue }
            // This display's top-left corner in global top-left coordinates.
            view.origin = CGPoint(x: p.frame.minX, y: mainH - p.frame.maxY)
            view.marks = marks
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

/// Draws the rings, numbers and bubbles in the style of the saved shots (src/point/shoot-darwin.js).
final class PointOverlayView: NSView {
    var origin = CGPoint.zero
    var marks: [PointOverlay.Mark] = []
    override var isFlipped: Bool { true }

    private let red = NSColor(srgbRed: 1, green: 0x3b / 255.0, blue: 0x30 / 255.0, alpha: 1)

    override func draw(_ dirtyRect: NSRect) {
        let now = Date()
        for (i, m) in marks.enumerated() {
            if !m.strokes.isEmpty { pen(m, newest: i == marks.count - 1, now: now); continue }
            let c = CGPoint(x: m.at.x - origin.x, y: m.at.y - origin.y)
            guard bounds.insetBy(dx: -80, dy: -80).contains(c) else { continue }
            // Pop in: from 1.5x and transparent to its size in 0.25 s.
            let t = min(1, now.timeIntervalSince(m.born) / 0.25)
            let ease = 1 - pow(1 - t, 3)
            let r = 46 * (1.5 - 0.5 * ease)
            NSGraphicsContext.current?.saveGraphicsState()
            let ring = NSBezierPath(ovalIn: NSRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r))
            NSColor.white.withAlphaComponent(0.9 * ease).setStroke(); ring.lineWidth = 9; ring.stroke()
            red.withAlphaComponent(ease).setStroke(); ring.lineWidth = 5; ring.stroke()
            let b: CGFloat = 15, bc = CGPoint(x: c.x + r * 0.72, y: c.y - r * 0.72)
            red.withAlphaComponent(ease).setFill()
            NSBezierPath(ovalIn: NSRect(x: bc.x - b, y: bc.y - b, width: 2 * b, height: 2 * b)).fill()
            let num = NSAttributedString(string: "\(m.n)", attributes: [.font: NSFont.boldSystemFont(ofSize: 17), .foregroundColor: NSColor.white])
            num.draw(at: CGPoint(x: bc.x - num.size().width / 2, y: bc.y - num.size().height / 2))
            if !m.words.isEmpty { bubble(m.words, below: CGPoint(x: c.x, y: c.y + r + 12), newest: i == marks.count - 1) }
            NSGraphicsContext.current?.restoreGraphicsState()
        }
    }

    /// Pen strokes in the ring's red over a white halo, fading in over 0.25 s; the words go under the drawing.
    private func pen(_ m: PointOverlay.Mark, newest: Bool, now: Date) {
        let a = min(1, now.timeIntervalSince(m.born) / 0.25)
        let path = NSBezierPath()
        for s in m.strokes {
            guard let first = s.first else { continue }
            path.move(to: CGPoint(x: first.x - origin.x, y: first.y - origin.y))
            for p in s.dropFirst() { path.line(to: CGPoint(x: p.x - origin.x, y: p.y - origin.y)) }
        }
        guard bounds.insetBy(dx: -80, dy: -80).intersects(path.bounds) else { return }
        path.lineCapStyle = .round; path.lineJoinStyle = .round
        NSGraphicsContext.current?.saveGraphicsState()
        NSColor.white.withAlphaComponent(0.9 * a).setStroke(); path.lineWidth = 9; path.stroke()
        red.withAlphaComponent(a).setStroke(); path.lineWidth = 5; path.stroke()
        if !m.words.isEmpty { bubble(m.words, below: CGPoint(x: path.bounds.midX, y: path.bounds.maxY + 12), newest: newest) }
        NSGraphicsContext.current?.restoreGraphicsState()
    }

    private func bubble(_ words: String, below p: CGPoint, newest: Bool) {
        let text = NSAttributedString(string: words, attributes: [.font: NSFont.systemFont(ofSize: 17), .foregroundColor: NSColor.white])
        let box = text.boundingRect(with: NSSize(width: 360, height: 200), options: [.usesLineFragmentOrigin])
        let w = ceil(box.width) + 24, h = ceil(box.height) + 16
        var x = p.x - w / 2, y = p.y
        x = max(8, min(bounds.width - w - 8, x))
        if y + h > bounds.height - 8 { y = p.y - h - 2 * 46 - 24 }
        NSColor(srgbRed: 0x1c / 255.0, green: 0x1c / 255.0, blue: 0x1e / 255.0, alpha: newest ? 0.86 : 0.7).setFill()
        NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: 10, yRadius: 10).fill()
        text.draw(with: NSRect(x: x + 12, y: y + 8, width: w - 24, height: h - 16), options: [.usesLineFragmentOrigin])
    }
}
