// The idle command bar's line of text: its placeholder and the backing under it, so the placeholder stays readable
// over a white or patterned desktop, where Liquid Glass lightens and a dim placeholder drops below 2:1 (C9 follow-up).
import SwiftUI

enum IdleBar {
    /// The task rows' reading fill (Pill.pill(reading:)): the backing has the same depth.
    static let fill = Color(white: 0.12, opacity: 0.78)
    /// The placeholder: white at this opacity reaches 4.5:1 over the fill even on light glass; typed words stay full
    /// white, so the two still read apart.
    static let placeholder = 0.66

    enum Style: String { case band, flat, none }
    /// The look under review: `band` (the listening scrim's soft profile) or `flat` (a filled capsule, like the task
    /// rows); `none` is the bar as it was. Captures pick one with `-idleBarStyle <style>` (read from the launch arguments).
    static var style: Style { Style(rawValue: UserDefaults.standard.string(forKey: "idleBarStyle") ?? "") ?? .band }
}

/// The backing under the idle bar's text, over the glass.
struct IdleBacking: View {
    var body: some View {
        Group {
            switch IdleBar.style {
            case .band:
                GeometryReader { geo in
                    let h = Double(geo.size.height), band = ListeningBand.text
                    LinearGradient(stops: (0...32).map { i in
                        let t = Double(i) / 32
                        return Gradient.Stop(color: IdleBar.fill.opacity(band.cover(t * h)), location: t)
                    }, startPoint: .top, endPoint: .bottom)
                }
            case .flat: IdleBar.fill
            case .none: Color.clear
            }
        }
        .clipShape(Capsule())
        .allowsHitTesting(false)
    }
}
