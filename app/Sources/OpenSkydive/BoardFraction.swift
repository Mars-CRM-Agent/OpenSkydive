import AppKit

/// A piece of a board text line: plain text, or a fraction drawn stacked (numerator over a bar over denominator).
/// The service sends them as `fracs` beside `lines` (src/point/textbox.js); the sizes here match it.
enum BoardPiece {
    case text(String)
    case fraction(String, String)

    static func decode(_ raw: Any?, lines: Int) -> [[BoardPiece]?] {
        guard let all = raw as? [Any] else { return Array(repeating: nil, count: lines) }
        return (0..<lines).map { i in
            guard i < all.count, let ps = all[i] as? [Any] else { return nil }
            return ps.compactMap { p in
                if let s = p as? String { return .text(s) }
                if let f = p as? [String: Any] { return .fraction(f["n"] as? String ?? "", f["d"] as? String ?? "") }
                return nil
            }
        }
    }
}

enum BoardLine {
    static let height: CGFloat = 1.3, fractionHeight: CGFloat = 2.5, fractionScale: CGFloat = 0.85
}

extension BoardText {
    func lineHeight(_ i: Int) -> CGFloat { size * (i < fracs.count && fracs[i] != nil ? BoardLine.fractionHeight : BoardLine.height) }
    func lineTop(_ i: Int) -> CGFloat { (0..<i).reduce(0) { $0 + lineHeight($1) } }
    var height: CGFloat { lineTop(lines.count) }

    /// The block's width estimated as the service does (CJK a full em, others 0.58 em), for the keep-out area.
    var estimatedWidth: CGFloat {
        func w(_ s: String, _ z: CGFloat) -> CGFloat { s.unicodeScalars.reduce(0) { $0 + ($1.value >= 0x2E80 ? z : z * 0.58) } }
        return lines.indices.map { i -> CGFloat in
            guard i < fracs.count, let ps = fracs[i] else { return w(lines[i], size) }
            return ps.reduce(0) { acc, p in
                switch p {
                case .text(let s): return acc + w(s, size)
                case .fraction(let n, let d): return acc + max(w(n, size * BoardLine.fractionScale), w(d, size * BoardLine.fractionScale)) + size * 0.3
                }
            }
        }.max() ?? 0
    }
}

extension BoardView {
    /// Draws line i of a text at its top-left: pieces in a row, a fraction's parts centred over its bar.
    func drawLine(_ t: BoardText, _ i: Int, at o: CGPoint, attrs: [NSAttributedString.Key: Any], color: NSColor, halo: NSColor) {
        let top = o.y + t.lineTop(i)
        guard i < t.fracs.count, let pieces = t.fracs[i] else {
            NSAttributedString(string: t.lines[i], attributes: attrs).draw(at: CGPoint(x: o.x, y: top))
            return
        }
        var small = attrs
        small[.font] = NSFont.systemFont(ofSize: t.size * BoardLine.fractionScale, weight: .medium)
        let bar = top + t.size * 1.2
        var x = o.x
        for p in pieces {
            switch p {
            case .text(let s):
                let a = NSAttributedString(string: s, attributes: attrs)
                a.draw(at: CGPoint(x: x, y: bar - t.size * 0.62))
                x += a.size().width
            case .fraction(let n, let d):
                let na = NSAttributedString(string: n, attributes: small), da = NSAttributedString(string: d, attributes: small)
                let w = max(na.size().width, da.size().width) + t.size * 0.3
                na.draw(at: CGPoint(x: x + (w - na.size().width) / 2, y: bar - na.size().height - t.size * 0.02))
                da.draw(at: CGPoint(x: x + (w - da.size().width) / 2, y: bar + t.size * 0.08))
                let line = NSBezierPath()
                line.move(to: CGPoint(x: x + t.size * 0.08, y: bar)); line.line(to: CGPoint(x: x + w - t.size * 0.08, y: bar))
                line.lineCapStyle = .round
                halo.setStroke(); line.lineWidth = max(1.2, t.size * 0.07) + 2.5; line.stroke()
                color.setStroke(); line.lineWidth = max(1.2, t.size * 0.07); line.stroke()
                x += w
            }
        }
    }
}
