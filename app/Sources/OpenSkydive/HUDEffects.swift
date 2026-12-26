// The command bar's light: VoiceGlowKit's voice glow (Libraries.dev, vendored in Sources/VoiceGlowKit)
// along the bottom edge, with the configuration tuned in the Libraries.dev Studio kept exactly:
// type .standard, cornerRadius 20, the dark theme's palette. Only listening shows it, driven by the mic
// level; a running task shows a text shimmer instead (TextShimmer).
import SwiftUI
import VoiceGlowKit

struct BottomGlow<S: Shape>: View {
    /// The host's outline. The Studio's cornerRadius 20 stays as tuned; the glow is clipped to this shape
    /// so its square-ish corners never spill past the 56 pt capsule (radius 28).
    var shape: S
    /// 0...1 loudness from SpeechInput (rms × 12, floored at 0.12), or nil for a running task.
    var level: CGFloat?
    /// The host's row of text, dimmed out of the glow behind it (VoiceGlowTextBand), or nil for none.
    var textBand: VoiceGlowTextBand? = nil

    var body: some View {
        let level = Self.glowLevel(level)
        var options = VoiceGlowOptions()
        options.textBand = textBand
        return VoiceGlowKit.VoiceGlow(
            type: .standard,
            levelProvider: { level },
            cornerRadius: 20,
            options: options
        ) {
            Color.clear
        }
        // The bar is dark grey glass in either system appearance, so the glow uses its dark theme,
        // the look the Studio preview was tuned in.
        .environment(\.colorScheme, .dark)
        .clipShape(shape)
        .allowsHitTesting(false)
    }

    /// VoiceGlowKit's own meter feeds it rms × 15.5 (base gain 5 × sensitivity 3.1); SpeechInput gives
    /// rms × 12 with a 0.12 floor for the level bars. Undo the floor (silence reads 0) and match the gain.
    static func glowLevel(_ level: CGFloat?) -> Double {
        guard let level, level > 0.121 else { return 0 }
        return min(1, Double(level) * 15.5 / 12)
    }
}

/// Listening: the glow follows the mic level, dimmed behind the bar's line of text so the words being
/// heard, the prompt and the language stay readable at the glow's brightest (4.5:1 or more).
struct VoiceGlow<S: Shape>: View {
    var shape: S
    var levels: [CGFloat]
    var body: some View { BottomGlow(shape: shape, level: levels.last ?? 0.12, textBand: ListeningBand.text) }
}

/// The listening bar's line of text and what keeps it readable (C9).
enum ListeningBand {
    /// The 17 pt line centred in the 56 pt bar (HUDView.input) runs from about 18 to 38 pt.
    static let text = VoiceGlowTextBand(top: 18, bottom: 38, maxDim: 0.9)
    /// Liquid Glass lightens over a bright desktop (linear luminance about 0.53 over white), where white words reach
    /// only about 1.8:1 even without the glow. Black at 0.75 under the text row brings the grey language label
    /// (secondary, white at about 55%) to 5:1 there; the words themselves reach far more.
    static let scrim = 0.75
    /// Windows eases its shield with time constants of 0.08 s up and 0.35 s down (GlowShield); about three of each.
    static func ease(_ listening: Bool) -> Animation { .easeOut(duration: listening ? 0.25 : 1.0) }
}

/// Listening: a dark band under the bar's line of text, over the glass, shaped like the glow's text band.
struct ListeningScrim: View {
    var body: some View {
        GeometryReader { geo in
            let h = Double(geo.size.height), band = ListeningBand.text
            LinearGradient(stops: (0...32).map { i in
                let t = Double(i) / 32
                return Gradient.Stop(color: .black.opacity(ListeningBand.scrim * band.cover(t * h)), location: t)
            }, startPoint: .top, endPoint: .bottom)
        }
        .clipShape(Capsule())
        .allowsHitTesting(false)
    }
}
