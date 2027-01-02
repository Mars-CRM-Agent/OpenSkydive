// Checks CursorPath and BadgeDodge (test/mac-run-cursors.test.js): where the agent cursors fly and where the running
// badge goes when a step lands under it. AppKit coordinates, origin bottom left.
import CoreGraphics
import Foundation

func check(_ ok: Bool, _ what: String) { if !ok { print("FAIL: \(what)"); exit(1) } }
func near(_ a: CGFloat, _ b: CGFloat, _ by: CGFloat = 0.01) -> Bool { abs(a - b) < by }

/// A 2560 x 1440 screen with a 30 pt menu bar; the badge hangs from its top centre.
let screen = CGRect(x: 0, y: 0, width: 2560, height: 1410)
let tip = CGPoint(x: 1272, y: 1374)

for end in [CGPoint(x: 400, y: 300), CGPoint(x: 2300, y: 900), CGPoint(x: 1272, y: 200), CGPoint(x: 1300, y: 1380)] {
    let p = CursorPath(from: tip, to: end, launch: true, top: screen.maxY)
    check(p.duration == 0.36, "every cursor takes the same time from the badge")
    check(p.point(at: 0) == tip && p.point(at: 1) == end, "starts at the badge's pointer and ends exactly on the target")
    var last = tip, travelled: CGFloat = 0
    for i in 1...100 {
        let q = p.point(at: Double(i) / 100)
        check(q.y <= screen.maxY + 0.01, "the arc stays under the menu bar")
        let d = hypot(end.x - q.x, end.y - q.y)
        travelled += hypot(q.x - last.x, q.y - last.y)
        if i > 60 { check(d <= hypot(end.x - last.x, end.y - last.y) + 0.01, "it settles without overshoot") }
        last = q
    }
    check(travelled < 1.35 * hypot(end.x - tip.x, end.y - tip.y) + 1, "no detour")
}

let a = CGPoint(x: 500, y: 500)
check(CursorPath(from: a, to: CGPoint(x: 501, y: 500), launch: false, top: 1410).duration == 0, "a point away: no flight")
check(near(CGFloat(CursorPath(from: a, to: CGPoint(x: 540, y: 500), launch: false, top: 1410).duration), 0.215), "short moves")
check(near(CGFloat(CursorPath(from: a, to: CGPoint(x: 2500, y: 500), launch: false, top: 1410).duration), 0.435), "long moves")
let level = CursorPath(from: a, to: CGPoint(x: 900, y: 500), launch: false, top: 1410)
check((1..<20).contains { level.point(at: Double($0) / 20).y > 540 }, "a level move bends up")

/// The badge (126 pt tall, a 320 pt capsule) with its top at `top`.
func dodge(_ x: CGFloat, _ y: CGFloat, top: CGFloat = 1410) -> CGFloat? {
    BadgeDodge.top(target: CGPoint(x: x, y: y), badge: CGRect(x: 1080, y: top - 126, width: 400, height: 126), width: 320, screen: screen)
}
check(dodge(400, 1350) == nil && dodge(1280, 1000) == nil && dodge(2000, 1350) == nil, "clear of the target: it stays")
check(dodge(1280, 1350) == 1292, "a step under it at the top of the screen: it goes below the cursor")
check(dodge(1280, 1292 - 60, top: 1292) == 1232 + 26 + 126, "with room above, it goes above")
for x in stride(from: CGFloat(900), to: 1700, by: 20) {
    for y in stride(from: CGFloat(20), through: 1400, by: 20) {
        for top in [CGFloat(1410), 900, 130] {
            guard let to = dodge(x, y, top: top) else { continue }
            check(to <= screen.maxY && to - 126 >= screen.minY, "the badge stays on the screen")
            check(y >= to + 20 || y <= to - 126 - 20, "and off the target")
        }
    }
}
print("ok")
