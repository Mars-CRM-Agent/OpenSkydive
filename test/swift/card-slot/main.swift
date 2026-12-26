// Checks CardSlot.frame (test/card-slot.test.js): the result card keeps the bar panel's gap under the bar's last
// row wherever the bar goes and at every scale, and sits above the bar where the screen ends under it.
import CoreGraphics
import Foundation

func check(_ ok: Bool, _ what: String) { if !ok { print("FAIL: \(what)"); exit(1) } }
func near(_ a: CGFloat, _ b: CGFloat) -> Bool { abs(a - b) < 0.01 }

let margin: CGFloat = 14
/// A 2560 x 1440 screen with a 30 pt menu bar (AppKit coordinates, origin bottom-left).
let screen = CGRect(x: 0, y: 0, width: 2560, height: 1410)
/// The bar panel (HUDController.size 600 x 136) with its top-left corner at `top` from the screen's top.
func bar(x: CGFloat = 980, top: CGFloat, scale s: CGFloat = 1) -> CGRect {
    CGRect(x: x, y: 1410 - top - 136 * s, width: 600 * s, height: 136 * s)
}
/// The card panel (OutputFloat.size: a 560 pt card plus its margin) for one or three lines of text.
func card(lines: CGFloat, scale s: CGFloat = 1) -> CGSize {
    CGSize(width: 588 * s, height: ((lines == 1 ? 40 : 40 + (lines - 1) * 20) + 2 * margin) * s)
}
func slot(_ b: CGRect, _ c: CGSize, scale s: CGFloat = 1) -> CGRect {
    CardSlot.frame(size: c, bar: b, under: b.minY, screen: screen, scale: s, margin: margin)
}
/// The gap between the bar's last row (its bottom inset above the panel's bottom) and the card's glass.
func gapUnder(_ b: CGRect, _ f: CGRect, scale s: CGFloat) -> CGFloat {
    (b.minY + CardSlot.barBottomInset * s) - (f.maxY - margin * s)
}

for s: CGFloat in [0.7, 1, 1.1, 1.6] {
    for lines: CGFloat in [1, 3] {
        let c = card(lines: lines, scale: s)
        // Dragged anywhere with room below: the same gap, centred under the bar.
        for top: CGFloat in [24, 50, 76, 400] {
            let b = bar(top: top, scale: s), f = slot(b, c, scale: s)
            check(near(gapUnder(b, f, scale: s), CardSlot.barBottomInset * s), "gap under the bar at top \(top), scale \(s), \(lines) lines")
            check(near(f.midX, b.midX), "centred under the bar at top \(top), scale \(s)")
        }
        // The bar moved down 26 pt (the #196 screenshot): the card moves the same 26 pt.
        let a = slot(bar(top: 50, scale: s), c, scale: s), d = slot(bar(top: 76, scale: s), c, scale: s)
        check(near(a.minY - d.minY, 26), "follows a 26 pt move at scale \(s)")
        // At the bottom edge: above the capsule, the same gap, never over the bar's rows.
        let low = bar(top: 1410 - 136 * s - 2, scale: s), f = slot(low, c, scale: s)
        let capsuleTop = low.maxY - CardSlot.barTopInset * s
        check(near((f.minY + margin * s) - capsuleTop, CardSlot.barBottomInset * s), "above the bar at the bottom edge, scale \(s), \(lines) lines")
        check(screen.contains(f), "on screen at the bottom edge, scale \(s)")
    }
}
// Near the right edge the card stays on screen, still clear of the bar vertically.
let r = bar(x: 2560 - 600, top: 50), rf = slot(r, card(lines: 1))
check(rf.maxX <= 2560 && near(gapUnder(r, rf, scale: 1), CardSlot.barBottomInset), "right edge")
// Moves: rounding is not a move, a drag or resize is.
check(!CardSlot.moved(CGRect(x: 0, y: 0, width: 10, height: 10), CGRect(x: 0.3, y: 0.2, width: 10.4, height: 10)), "rounding")
check(CardSlot.moved(CGRect(x: 0, y: 0, width: 10, height: 10), CGRect(x: 0, y: -26, width: 10, height: 10)), "a 26 pt move")
check(CardSlot.moved(CGRect(x: 0, y: 0, width: 10, height: 10), CGRect(x: 0, y: 0, width: 10, height: 24)), "a resize")
print("ok")
