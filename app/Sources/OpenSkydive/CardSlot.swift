// Where the result card sits next to the command bar (OutputFloat.barSlot). Kept free of AppKit state so
// test/card-slot.test.js can check the geometry: the card keeps the same gap under the bar's last row wherever
// the bar is dragged, at every scale, and goes above the bar when the screen ends below it.
import CoreGraphics

enum CardSlot {
    /// The bar panel's room under its last row: HUDView's 14 pt padding and the panel's 4 pt of slack.
    static let barBottomInset: CGFloat = 18
    /// The bar panel's room above its capsule: HUDView's padding.
    static let barTopInset: CGFloat = 14

    /// The card's panel frame for a card of `size` (its glass edge `margin` included) hanging from `under`: the
    /// bar's bottom edge, or under RunBadge with the bar away. The card's glass starts at `under`, so it keeps the
    /// bar panel's own inset as the gap. With no room below on `screen`, the card goes above the bar's capsule with
    /// the same gap. `bar` is the bar's frame without an open menu's extra room; `scale` is the bar's scale.
    static func frame(size: CGSize, bar: CGRect, under: CGFloat, screen: CGRect?, scale: CGFloat, margin: CGFloat) -> CGRect {
        let m = margin * scale
        var f = CGRect(x: bar.midX - size.width / 2, y: under - size.height + m, width: size.width, height: size.height)
        guard let vf = screen else { return f }
        if f.minY < vf.minY {
            let gap = barBottomInset * scale
            let above = bar.maxY - barTopInset * scale + gap - m
            if above + size.height <= vf.maxY { f.origin.y = above }
        }
        f.origin.x = min(max(f.minX, vf.minX), vf.maxX - f.width)
        f.origin.y = min(max(f.minY, vf.minY), vf.maxY - f.height)
        return f
    }

    /// A bar move or resize worth following: less than half a point is rounding, not a move.
    static func moved(_ from: CGRect, _ to: CGRect) -> Bool {
        abs(from.minX - to.minX) > 0.5 || abs(from.minY - to.minY) > 0.5
            || abs(from.width - to.width) > 0.5 || abs(from.height - to.height) > 0.5
    }
}
