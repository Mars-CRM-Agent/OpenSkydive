// The way an agent's cursor flies and the way the running badge gets out of it, as plain geometry in AppKit coordinates
// (origin bottom left), so test/mac-run-cursors.test.js can check it. The Windows app draws the same motion
// (AgentCursorWindow.Motion.cs, RunBadge.Dodge.cs).
import CoreGraphics

/// One flight of a pointer tip: an arc that bends up, away from the badge's capsule, and settles without overshoot.
struct CursorPath {
    let start: CGPoint
    let end: CGPoint
    let duration: Double
    private let bend: CGVector

    /// Seconds between two cursors leaving the badge.
    static let spacing = 0.11

    /// `launch`: the first flight, out of the badge. `top`: the highest y the arc may use (the screen's visible top).
    init(from start: CGPoint, to end: CGPoint, launch: Bool, top: CGFloat) {
        self.start = start
        self.end = end
        let dx = end.x - start.x, dy = end.y - start.y
        let distance = (dx * dx + dy * dy).squareRoot()
        guard distance >= 2 else { duration = 0; bend = .zero; return }
        duration = launch ? 0.36 : min(max(0.184 + 0.00034 * Double(distance), 0.215), 0.435)
        let height = min(distance * (launch ? 0.20 : 0.15), 68)
        let lift = abs(dx) / distance * height
        bend = CGVector(dx: (dx >= 0 ? -1 : 1) * dy / distance * height,
                        dy: min(lift, max(0, (top - max(start.y, end.y)) / 2)))
    }

    /// Where the tip is at progress `t`: a quick departure, then an ease into the exact target.
    func point(at t: Double) -> CGPoint {
        guard t < 1 else { return end }
        let e = CGFloat(1 - (1 - t) * (1 - t) * (1 + 0.85 * t)), arc = 4 * e * (1 - e)
        return CGPoint(x: start.x + (end.x - start.x) * e + bend.dx * arc,
                       y: start.y + (end.y - start.y) * e + bend.dy * arc)
    }
}

enum BadgeDodge {
    /// The new top edge of a badge that would cover `target` or the cursor landing on it: above the target, else below
    /// it; nil when the badge is clear of it or has nowhere to go. `badge` is the mark and capsule as drawn, `width` the
    /// wider of the two.
    static func top(target: CGPoint, badge: CGRect, width: CGFloat, screen: CGRect) -> CGFloat? {
        let half = width / 2
        // The cursor and its name tag reach right of and below the tip, so the badge needs more room on its left and top.
        guard target.x >= badge.midX - half - 108, target.x <= badge.midX + half + 12,
              target.y <= badge.maxY + 48, target.y >= badge.minY - 8 else { return nil }
        let above = (target.y + 26 + badge.height).rounded(.up)
        let below = (target.y - 58).rounded(.down)
        let top = above <= screen.maxY ? above : max(below, screen.minY + badge.height)
        return abs(top - badge.maxY) < 0.5 || top > screen.maxY ? nil : top
    }
}
