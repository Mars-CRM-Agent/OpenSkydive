import Foundation
import SwiftUI

// MARK: - Text band

/// A soft, full-width band that dims the glow behind a row of text, by as much as the glow is bright,
/// so words over the glow stay readable while its colours, shape and rhythm are kept everywhere else.
/// It follows the Windows command bar's GlowShield (app-win, CommandBar/VoiceGlowKit/GlowShield.cs):
/// the text box padded 3 pt, spread 3 pt up and down, a vertical Gaussian of σ 9 pt, the full width.
/// Not part of the Libraries.dev original.
public struct VoiceGlowTextBand: Sendable, Equatable {
    /// The text row, in pt from the top of the glow's view.
    public var top: Double
    public var bottom: Double
    /// The share of the glow taken out under the text at full brightness, 0–1.
    public var maxDim: Double
    public var pad: Double = 3
    public var spread: Double = 3
    public var sigma: Double = 9

    public init(top: Double, bottom: Double, maxDim: Double) {
        self.top = top
        self.bottom = bottom
        self.maxDim = maxDim
    }

    /// How much of the band covers row `y`, 0–1: 1 over the text row, falling off softly above and below.
    public func cover(_ y: Double) -> Double {
        let a = top - pad - spread, b = bottom + pad + spread
        let s = max(0.5, sigma) * 2.0.squareRoot()
        let blurred = { (y: Double) in 0.5 * (erf((y - a) / s) - erf((y - b) / s)) }
        // Normalised so the whole text row is covered fully (the Windows shield lifts its blurred field the same way).
        let edge = min(blurred(top), blurred(bottom))
        return edge > 0 ? min(1, blurred(y) / edge) : 0
    }

    /// The share of the glow kept at row `y` while the glow's brightness is `need` (0–1).
    public func keep(_ y: Double, need: Double) -> Double {
        1 - maxDim * min(max(need, 0), 1) * cover(y)
    }

    /// The glow's brightness for the band: the frame's presence times its glow (0.15 at rest, 1 at full voice),
    /// already smoothed by the engine's attack and release, so the band rises and falls with the glow itself.
    static func need(_ frame: VoiceGlowFrame) -> Double { frame.presence * frame.glow }

    /// A vertical alpha mask over `height` pt: opaque where the glow is kept, clear where it is taken out.
    func mask(need: Double, height: Double) -> LinearGradient {
        let n = 32
        let stops = (0...n).map { i -> Gradient.Stop in
            let t = Double(i) / Double(n)
            return .init(color: .black.opacity(keep(t * height, need: need)), location: t)
        }
        return LinearGradient(stops: stops, startPoint: .top, endPoint: .bottom)
    }
}
