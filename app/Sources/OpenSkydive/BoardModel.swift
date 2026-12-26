// The screen board's data (docs/screen-board.md): what one mark_screen call with items draws, decoded from the
// service's mark event {shape: "board", board: {id, paths, texts, anchor}, clear?}. Coordinates are global
// screen points with a top-left origin on the main display, already placed by the service (src/point/board.js):
// the app only strokes, fills and writes. BoardOverlay draws them; BoardWatch keeps them with their page.
import AppKit

struct BoardPath {
    let points: [CGPoint]
    let color: NSColor
    let width: CGFloat
    let fill: NSColor?
    let dashed: Bool
    let item: Int
}

struct BoardText {
    let origin: CGPoint
    let lines: [String]
    let color: NSColor
    let size: CGFloat
    let item: Int
}

/// The window the drawings belong to, as it was when the screen was looked at.
struct BoardAnchor {
    let window: CGWindowID
    let frame: CGRect
}

struct BoardDrawing {
    let id: String
    let paths: [BoardPath]
    let texts: [BoardText]
    let anchor: BoardAnchor?
    /// The page's printed lines inside the anchor window (global, top-left), for the result card to keep off.
    var print: [CGRect] = []
    var born = Date()
    /// Items in the order they appear (each fades in a moment after the one before).
    var items: Int { max(paths.map(\.item).max() ?? -1, texts.map(\.item).max() ?? -1) + 1 }
}

extension BoardDrawing {
    /// A board mark event's `board` object; nil when it carries nothing to draw.
    init?(json o: [String: Any]) {
        func pts(_ v: Any?) -> [CGPoint] {
            (v as? [[Double]] ?? []).compactMap { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
        }
        let paths: [BoardPath] = (o["paths"] as? [[String: Any]] ?? []).compactMap { p in
            let points = pts(p["pts"])
            guard points.count >= 2 else { return nil }
            let color = NSColor(boardHex: p["color"] as? String) ?? .systemBlue
            let fill = (p["fill"] as? Bool ?? false) ? (NSColor(boardHex: p["fillColor"] as? String) ?? color) : nil
            return BoardPath(points: points, color: color, width: CGFloat(p["width"] as? Double ?? 2.6), fill: fill,
                             dashed: p["dash"] as? Bool ?? false, item: p["item"] as? Int ?? 0)
        }
        let texts: [BoardText] = (o["texts"] as? [[String: Any]] ?? []).compactMap { t in
            guard let x = t["x"] as? Double, let y = t["y"] as? Double, let lines = t["lines"] as? [String] else { return nil }
            return BoardText(origin: CGPoint(x: x, y: y), lines: lines, color: NSColor(boardHex: t["color"] as? String) ?? .systemBlue,
                             size: CGFloat(t["size"] as? Double ?? 17), item: t["item"] as? Int ?? 0)
        }
        guard !paths.isEmpty || !texts.isEmpty else { return nil }
        var anchor: BoardAnchor?
        if let a = o["anchor"] as? [String: Any], let id = a["id"] as? Int, let x = a["x"] as? Double, let y = a["y"] as? Double,
           let w = a["width"] as? Double, let h = a["height"] as? Double {
            anchor = BoardAnchor(window: CGWindowID(id), frame: CGRect(x: x, y: y, width: w, height: h))
        }
        let print: [CGRect] = (o["print"] as? [[Double]] ?? []).compactMap { b in
            b.count == 4 && b[2] > b[0] && b[3] > b[1] ? CGRect(x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1]) : nil
        }
        self.init(id: o["id"] as? String ?? UUID().uuidString, paths: paths, texts: texts, anchor: anchor, print: print)
    }
}

extension NSColor {
    /// "#RRGGBB" in sRGB; nil for anything else.
    convenience init?(boardHex hex: String?) {
        guard let hex, hex.count == 7, hex.hasPrefix("#"), let v = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        self.init(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    }

    /// Light colours (white, yellow, green) get a dark halo, dark ones a light halo, so both read on a page or a desktop.
    var boardHalo: NSColor {
        let c = usingColorSpace(.sRGB) ?? self
        let lum = 0.2126 * c.redComponent + 0.7152 * c.greenComponent + 0.0722 * c.blueComponent
        return lum > 0.55 ? NSColor.black.withAlphaComponent(0.55) : NSColor.white.withAlphaComponent(0.7)
    }
}
