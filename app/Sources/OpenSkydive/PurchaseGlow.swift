// The flame at the foot of the plan card: the website's glyph field (site/pricing-field.js), number for number. "0"
// and "1" drift up in amber to orange over a warm wash, across the whole card. Windows draws the same field
// (PurchaseGlow.cs). One still frame under Reduce Motion.
import SwiftUI

struct PurchaseGlow: View {
    static let height: CGFloat = 112
    private static let cell: CGFloat = 15
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var born = Date()

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 25, paused: reduceMotion)) { time in
            Canvas { context, size in draw(context, size, reduceMotion ? 1 : time.date.timeIntervalSince(born)) }
        }
        .frame(height: Self.height)
        // The website's mask (site/pricing.css `.plan .field`).
        .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.3),
                                     .init(color: .black.opacity(0.35), location: 0.58), .init(color: .clear, location: 0.78)],
                             startPoint: .bottom, endPoint: .top))
        .allowsHitTesting(false).accessibilityHidden(true)
    }

    private func draw(_ context: GraphicsContext, _ size: CGSize, _ t: Double) {
        let cols = Int((size.width / Self.cell).rounded(.up)), rows = Int((size.height / Self.cell).rounded(.up))
        let foot = CGPoint(x: 0, y: size.height), top = CGPoint(x: 0, y: size.height * 0.25)
        var wash = context
        wash.opacity = 0.28
        wash.fill(Path(CGRect(x: 0, y: top.y, width: size.width, height: size.height - top.y)),
                  with: .linearGradient(Gradient(colors: [PurchaseStyle.amber, PurchaseStyle.orange]), startPoint: foot, endPoint: top))
        for r in 0..<rows {
            let lift = 1 - (Double(r) + 0.5) / Double(rows) // 0 at the foot, 1 at the top
            let rise = 1.2 - lift * 1.35
            guard rise > 0 else { continue }
            let ink = Self.ink(lift / 0.75)
            let glyphs = ["0", "1"].map { context.resolve(Text(verbatim: $0).font(.system(size: 12, weight: .semibold, design: .monospaced)).foregroundStyle(ink)) }
            for c in 0..<cols {
                let x = Double(c), y = Double(r), seed = Self.hash(x * 3.7 + 1, y * 5.3 + 2)
                // Sampling further down the noise as time passes moves its shapes up the card.
                let n = Self.noise(x * 0.16, y * 0.16 + t * 0.55) * 0.75 + Self.noise(x * 0.5 + 9, y * 0.5 + t * 1.3) * 0.25
                let v = n * rise + (seed - 0.5) * 0.18
                guard v >= 0.38 else { continue }
                var glyph = context
                glyph.opacity = min(0.92, (v - 0.34) * 1.9) * (0.7 + 0.3 * sin(t * 3 + seed * 20))
                let one = Self.hash(x + (t * (2 + seed * 3)).rounded(.down), y) > 0.5
                glyph.draw(glyphs[one ? 1 : 0], at: CGPoint(x: (CGFloat(c) + 0.5) * Self.cell, y: (CGFloat(r) + 0.5) * Self.cell))
            }
        }
    }

    /// Amber (#eab308) at the foot to orange (#ff7a2f) at a quarter from the top.
    private static func ink(_ at: Double) -> Color {
        let p = min(1, max(0, at))
        return Color(red: (234 + 21 * p) / 255, green: (179 - 57 * p) / 255, blue: (8 + 39 * p) / 255)
    }

    // Smooth value noise on a lattice.
    private static func hash(_ x: Double, _ y: Double) -> Double { let s = sin(x * 127.1 + y * 311.7) * 43758.5453; return s - s.rounded(.down) }
    private static func noise(_ x: Double, _ y: Double) -> Double {
        let xi = x.rounded(.down), yi = y.rounded(.down)
        func ease(_ v: Double) -> Double { v * v * (3 - 2 * v) }
        let xf = ease(x - xi), yf = ease(y - yi)
        let a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
        return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf
    }
}
