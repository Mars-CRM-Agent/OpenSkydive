// Where a move of the command bar lands: the agents' place_bar tool (src/agent/barplace.js, through
// openskydive://set) and the "Reset to center" button in Settings. Geometry only, in AppKit coordinates (y up),
// so test/bar-spot.test.js checks it without a screen. The Windows app's copy is BarSpot.cs.
import CoreGraphics

enum BarMove: Equatable {
    /// A place on the bar's screen: default, top_left, top, top_right, left, middle, right, bottom_left, bottom, bottom_right.
    case to(String)
    /// Steps right and down (negative: left and up).
    case nudge(dx: Int, dy: Int)

    static let places = ["default", "top_left", "top", "top_right", "left", "middle", "right", "bottom_left", "bottom", "bottom_right"]
    /// Points one nudge step moves the bar.
    static let step: CGFloat = 60
    /// Gap between the menu bar and the bar's panel at its default place.
    static let topGap: CGFloat = 24

    static func place(_ name: String) -> BarMove? { places.contains(name) ? .to(name) : nil }

    /// "down:2" as openskydive://set?barNudge= carries it; the steps are 1 to 10.
    static func nudge(_ value: String) -> BarMove? {
        let part = value.split(separator: ":", omittingEmptySubsequences: false)
        guard let way = part.first, part.count <= 2, let n = part.count == 2 ? Int(part[1]) : 1, (1...10).contains(n) else { return nil }
        switch way {
        case "up": return .nudge(dx: 0, dy: -n)
        case "down": return .nudge(dx: 0, dy: n)
        case "left": return .nudge(dx: -n, dy: 0)
        case "right": return .nudge(dx: n, dy: 0)
        default: return nil
        }
    }

    /// The top-left corner of a bar of `size` after this move from `corner`, whole on the visible part of its screen.
    func corner(from corner: CGPoint, size: CGSize, in visible: CGRect) -> CGPoint {
        var p = corner
        switch self {
        case .nudge(let dx, let dy):
            p.x += CGFloat(dx) * Self.step
            p.y -= CGFloat(dy) * Self.step
        case .to(let place):
            if place.hasSuffix("left") { p.x = visible.minX } else if place.hasSuffix("right") { p.x = visible.maxX - size.width } else {
                p.x = visible.midX - size.width / 2
            }
            if place.hasPrefix("top_") { p.y = visible.maxY } else if place.hasPrefix("bottom") { p.y = visible.minY + size.height } else if place == "middle" {
                p.y = visible.midY + size.height / 2
            } else if place == "default" || place == "top" { p.y = visible.maxY - Self.topGap }
        }
        return Self.clamped(p, size: size, in: visible)
    }

    /// `p` moved so that the whole bar is visible; on a screen smaller than the bar its top left shows.
    static func clamped(_ p: CGPoint, size: CGSize, in visible: CGRect) -> CGPoint {
        CGPoint(x: max(min(p.x, visible.maxX - size.width), visible.minX),
                y: min(max(p.y, visible.minY + size.height), visible.maxY))
    }
}
