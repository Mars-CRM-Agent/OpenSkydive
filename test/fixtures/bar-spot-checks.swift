// Checks of BarSpot.swift, compiled together with it by test/bar-spot.test.js (macOS only).
import Foundation

@main struct Checks {
    static func main() {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("FAIL \(what)") } }
        let main = CGRect(x: 0, y: 80, width: 1728, height: 1000)        // Dock at the bottom, menu bar above
        let second = CGRect(x: -2560, y: 200, width: 2560, height: 1415) // left of the main screen, higher
        let bar = CGSize(width: 600, height: 136)
        func at(_ to: String, _ vf: CGRect) -> CGPoint { BarMove.place(to)!.corner(from: CGPoint(x: -2000, y: 900), size: bar, in: vf) }
        check("default", at("default", main) == CGPoint(x: 564, y: 1056))
        check("top left", at("top_left", main) == CGPoint(x: 0, y: 1080))
        check("bottom right", at("bottom_right", main) == CGPoint(x: 1128, y: 216))
        check("middle", at("middle", main) == CGPoint(x: 564, y: 648))
        check("left keeps the height", at("left", second) == CGPoint(x: -2560, y: 900))
        check("right keeps the height", at("right", second) == CGPoint(x: -600, y: 900))
        check("default on the second screen", at("default", second) == CGPoint(x: -1580, y: 1591))
        let from = CGPoint(x: 100, y: 1000)
        check("down two steps", BarMove.nudge("down:2")!.corner(from: from, size: bar, in: main) == CGPoint(x: 100, y: 880))
        check("one step by default", BarMove.nudge("right")!.corner(from: from, size: bar, in: main) == CGPoint(x: 160, y: 1000))
        check("a nudge stops at the edge", BarMove.nudge("up:10")!.corner(from: from, size: bar, in: main) == CGPoint(x: 100, y: 1080))
        check("a nudge stays on its screen", BarMove.nudge("right:10")!.corner(from: CGPoint(x: -700, y: 900), size: bar, in: second) == CGPoint(x: -600, y: 900))
        for place in BarMove.places { for vf in [main, second] { for s in [0.7, 1.0, 1.6] {
            let size = CGSize(width: 600 * s, height: 136 * s)
            let p = BarMove.place(place)!.corner(from: CGPoint(x: 9000, y: -9000), size: size, in: vf)
            check("\(place) is whole at \(s)", vf.contains(CGRect(x: p.x, y: p.y - size.height, width: size.width, height: size.height)))
        } } }
        for bad in ["down:0", "down:11", "down:x", "down:-1", "down:1:2", "sideways", ""] { check("nudge \(bad)", BarMove.nudge(bad) == nil) }
        check("unknown place", BarMove.place("moon") == nil)
        print(failed == 0 ? "BarSpot: all checks passed" : "BarSpot: \(failed) failed")
        exit(failed == 0 ? 0 : 1)
    }
}
