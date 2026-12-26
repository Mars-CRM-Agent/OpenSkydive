// The command bar's one capsule style. Everything under the bar uses it: the status row (MCP, Agent and
// the Settings gear), the output card and its close disc, and the task rows. Every size is a multiple of 8.
import SwiftUI

enum Pill {
    /// A capsule's height, and the diameter of a round control beside it.
    static let height: CGFloat = 40
    /// Between two capsules in a row, and between two rows.
    static let gap: CGFloat = 8
    /// From a capsule's rounded end to its content.
    static let inset: CGFloat = 16
    /// Between the symbol, the text and a trailing chevron inside a capsule.
    static let spacing: CGFloat = 8
    /// The bar and every row under it are this wide at most.
    static let width: CGFloat = 560
    /// The one type for every capsule label and glyph.
    static let font = Font.system(size: 16, weight: .semibold)
    /// The reading fill under the glass of a capsule with words (the task rows, the status row, the output card, the
    /// idle bar's band): over a white or patterned desktop the glass alone lets white words drop to about 1.8:1.
    static let readingFill = Color(white: 0.12, opacity: 0.78)
}

extension View {
    /// A capsule label: the pill's inset and height on dark glass.
    /// `reading`: a task row's denser fill, so its small words keep 4.5:1 over a white or patterned desktop, where the
    /// bar's own glass alone lets the white text drop to about 1.8:1 (report osd-multitask-ui-confirm).
    func pill(reading: Bool = false) -> some View {
        self.font(Pill.font)
            .padding(.horizontal, Pill.inset)
            .frame(height: Pill.height)
            .background(Capsule().fill(reading ? Pill.readingFill : .clear))
            .contentShape(Capsule())
            .darkGlass(in: Capsule())
    }

    /// A round control as tall as a capsule (the gear, the speaker, the output's close), on the reading fill.
    func pillDisc() -> some View {
        self.font(Pill.font)
            .frame(width: Pill.height, height: Pill.height)
            .background(Circle().fill(Pill.readingFill))
            .contentShape(Circle())
            .darkGlass(in: Circle())
    }
}

/// The down chevron of a capsule that opens something: the pill type, one step smaller.
struct PillChevron: View {
    var open: Bool
    var body: some View {
        Image(systemName: "chevron.down")
            .font(Pill.font)
            .imageScale(.small)
            .rotationEffect(.degrees(open ? 180 : 0))
    }
}
