// The idle command bar's line of text: its placeholder and the backing under it, so the placeholder stays readable
// over a white or patterned desktop, where Liquid Glass lightens and a dim placeholder drops below 2:1 (C9 follow-up).
import SwiftUI

enum IdleBar {
    /// The task rows' reading fill (Pill.pill(reading:)): the backing has the same depth.
    static let fill = Color(white: 0.12, opacity: 0.78)
    /// The placeholder: white at this opacity reaches 4.5:1 over the fill even on light glass; typed words stay full
    /// white, so the two still read apart.
    static let placeholder = 0.66
}

/// The backing under the idle bar's text, over the glass: the listening scrim's soft band, so the bar keeps one look
/// when listening starts.
struct IdleBacking: View {
    var body: some View {
        GeometryReader { geo in
            let h = Double(geo.size.height), band = ListeningBand.text
            LinearGradient(stops: (0...32).map { i in
                let t = Double(i) / 32
                return Gradient.Stop(color: IdleBar.fill.opacity(band.cover(t * h)), location: t)
            }, startPoint: .top, endPoint: .bottom)
        }
        .clipShape(Capsule())
        .allowsHitTesting(false)
    }
}
