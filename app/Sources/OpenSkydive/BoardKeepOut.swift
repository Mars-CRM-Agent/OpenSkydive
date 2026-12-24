// Where the result card may go while the screen board shows (docs/screen-board.md): a card under the bar sat on the
// first line of the writing (review of 2026-12-23), so with writing on the screen the card takes the nearest spot of
// a few (where it would go, the same height at the screen's sides, the screen's corners, its bottom middle) that
// covers the least writing, then the least of the page the writing belongs to. Without writing nothing changes.
import AppKit

struct BoardKeepOut {
    /// Each drawn item's box, AppKit coordinates.
    let writing: [NSRect]
    /// The window the writing belongs to (the question's page), AppKit coordinates.
    let page: NSRect?

    /// The card's frame: `f` itself when it covers nothing, else the candidate that covers least, on `vf`.
    /// `inset` is the clear margin round the card's glass inside its frame.
    func place(_ f: NSRect, in vf: NSRect, inset: CGFloat) -> NSRect {
        let gap: CGFloat = 12, w = f.width, h = f.height
        let xs = [vf.minX + gap - inset, vf.maxX - w - gap + inset], ys = [vf.maxY - h - gap + inset, vf.minY + gap - inset]
        var spots = [f, NSRect(x: xs[0], y: f.minY, width: w, height: h), NSRect(x: xs[1], y: f.minY, width: w, height: h)]
        for y in ys { for x in xs { spots.append(NSRect(x: x, y: y, width: w, height: h)) } }
        spots.append(NSRect(x: vf.midX - w / 2, y: ys[1], width: w, height: h))
        func cost(_ r: NSRect) -> CGFloat {
            let card = r.insetBy(dx: inset, dy: inset)
            let ink = writing.reduce(CGFloat(0)) { $0 + area(card.intersection($1)) }
            // Any writing covered outweighs any page covered (a corner of "started" under the card, 2026-12-24).
            return ink * 1e6 + area(card.intersection(page ?? .zero))
        }
        var best = f, low = cost(f)
        for s in spots.dropFirst() where cost(s) < low - 1 { best = s; low = cost(s) }
        return best
    }

    private func area(_ r: NSRect) -> CGFloat { r.isNull || r.isEmpty ? 0 : r.width * r.height }
}

extension BoardOverlay {
    /// The board as the result card should avoid it; nil when nothing is written or the board is hidden.
    func keepOut() -> BoardKeepOut? {
        guard !boards.isEmpty, !hidden else { return nil }
        let mainH = NSScreen.screens.first?.frame.height ?? 0
        // Board points are top-left global coordinates, drawn moved by the page's scroll (offset).
        func flip(_ x0: CGFloat, _ y0: CGFloat, _ x1: CGFloat, _ y1: CGFloat, pad: CGFloat) -> NSRect {
            NSRect(x: x0 + offset.x - pad, y: mainH - (y1 + offset.y) - pad, width: x1 - x0 + 2 * pad, height: y1 - y0 + 2 * pad)
        }
        var rects: [NSRect] = []
        for b in boards {
            for p in b.paths {
                let xs = p.points.map(\.x), ys = p.points.map(\.y)
                rects.append(flip(xs.min()!, ys.min()!, xs.max()!, ys.max()!, pad: p.width + 4))
            }
            for t in b.texts {
                let w = t.lines.map { line in line.unicodeScalars.reduce(CGFloat(0)) { $0 + ($1.value >= 0x2E80 ? t.size : t.size * 0.58) } }.max() ?? 0
                rects.append(flip(t.origin.x, t.origin.y, t.origin.x + w, t.origin.y + CGFloat(t.lines.count) * t.size * 1.3, pad: 6))
            }
        }
        let page = boards.last(where: { $0.anchor != nil })?.anchor.map { a in
            NSRect(x: a.frame.minX, y: mainH - a.frame.maxY, width: a.frame.width, height: a.frame.height)
        }
        return BoardKeepOut(writing: rects, page: page)
    }
}
