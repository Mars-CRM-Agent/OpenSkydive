// Onboarding page 3: the three macOS approvals with live status and a Grant action each, beside a demo
// of the part people get stuck on: dragging OpenSkydive from the helper panel into a System Settings
// list and switching it on. Continue unlocks once everything is granted; Set up later moves on anyway.
// Accessibility, the approval most often missed, stands out with a tinted row and a line pointing at the tile.
// The approvals card starts on the line of the demo window's top edge in every language: the page measures both
// edges and the free space above Continue (PermissionEdges). A card that starts higher moves down into that space,
// keeping at least minGap above Continue, and the demo moves up by whatever is left; a card that starts lower moves
// the demo down. Both moves are offsets, which take no layout space: the readers measure the edges and the free space
// as they are with no adjustment, so nothing feeds back (an English page that already fills the window stays as it is).
// Title, description and the buttons keep their size (layoutPriority) and place; the title never shrinks.
import SwiftUI

struct PermissionsPage: View {
    @ObservedObject var status: PermissionStatus
    var next: () -> Void
    @State private var start = Date()
    @State private var cardDrop: CGFloat = 0
    @State private var demoShift: CGFloat = 0
    private static let minGap: CGFloat = 16

    var body: some View {
        HStack(alignment: .center, spacing: 48) {
            TimelineView(.animation) { ctx in
                PermissionDemo(t: loopTime(ctx.date, since: start, period: PermissionDemo.period))
            }
            .offset(y: demoShift)
            .background(PermissionEdges.reader(\.demo, offset: PermissionDemo.window.minY))
            VStack(alignment: .leading, spacing: 0) {
                Text("Give OpenSkydive a hand").font(.system(size: 36, weight: .bold)).tracking(-1.2)
                    .foregroundStyle(Onb.headline).lineLimit(2).minimumScaleFactor(0.8)
                    .layoutPriority(1)
                Text("Three macOS approvals let it see, click and listen while it works in the background. You can take them back any time in System Settings.")
                    .font(.system(size: 14)).foregroundStyle(Onb.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 10)
                    .layoutPriority(1)
                VStack(spacing: 0) {
                    ForEach(Array(Permission.allCases.enumerated()), id: \.element) { i, p in
                        if i > 0 { Divider().overlay(Color.white.opacity(0.08)) }
                        PermissionRow(permission: p, granted: status.granted[p] == true)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 18)) // a highlighted first or last row follows the card's corners
                .background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.07)))
                .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Color.white.opacity(0.1)))
                .offset(y: cardDrop)
                .background(PermissionEdges.reader(\.card))
                .padding(.top, 22)
                .layoutPriority(1)
                HStack(spacing: 12) {
                    Text("Not in the list?").font(.system(size: 12, weight: .semibold))
                    Text("Drag this tile into it.").font(.system(size: 12)).foregroundStyle(Onb.secondary)
                    Spacer()
                    AppTile().fixedSize()
                }
                .offset(y: cardDrop)
                .padding(.top, 14)
                .layoutPriority(1)
                Color.clear.frame(minHeight: Self.minGap, maxHeight: .infinity)
                    .background(PermissionEdges.reader(\.room, height: true))
                // Both sit on the bright glow, so they get the opaque backing (Onb.glowBacking).
                OnbPrimaryButton(title: String(ui: "Continue"), wide: true, onGlow: true, action: next)
                    .disabled(!status.requiredGranted)
                SecondaryLink(title: String(ui: "Set up later"), size: 15, height: 36, backed: true, action: next)
                    .padding(.top, 6)
            }
            .frame(width: 450)
        }
        .coordinateSpace(name: PermissionEdges.space)
        .onPreferenceChange(PermissionEdges.self) { edges in
            guard let demo = edges.demo, let card = edges.card, let room = edges.room else { return }
            // The readers sit outside the offsets, so every edge is where it would be with no adjustment: one pass settles it.
            let gap = half(demo - card)
            let drop = gap > 0 ? min(gap, half(max(0, room - Self.minGap))) : 0
            let shift = gap > 0 ? drop - gap : -gap
            if cardDrop != drop { cardDrop = drop }
            if demoShift != shift { demoShift = shift }
        }
        .padding(.top, 64)
        .padding(.horizontal, 48)
        .padding(.bottom, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func half(_ v: CGFloat) -> CGFloat { (v * 2).rounded() / 2 }
}

/// One approval: its symbol, name and purpose, and Grant access or a granted check.
struct PermissionRow: View {
    let permission: Permission
    let granted: Bool
    private var stressed: Bool { permission == .accessibility }

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: permission.symbol)
                .font(.system(size: 17, weight: .semibold))
                .frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.1)))
            VStack(alignment: .leading, spacing: 2) {
                Text(permission.title).font(.system(size: 15, weight: .semibold))
                Text(permission.detail).font(.system(size: 11)).foregroundStyle(Onb.secondary)
                    .lineLimit(5).fixedSize(horizontal: false, vertical: true)
                if stressed {
                    Text("Most often missed: once it is open, if OpenSkydive is not in the list, drag the tile below into it.")
                        .font(.system(size: 11, weight: .semibold)).foregroundStyle(Onb.accent)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                }
            }
            Spacer(minLength: 8)
            if granted {
                Label("Granted", systemImage: "checkmark.circle.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(OnbStatus.green)
            } else {
                Button { permission.request() } label: {
                    HStack(spacing: 5) {
                        Text("Grant access")
                        Image(systemName: "arrow.up.right")
                    }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(height: 30)
                    .background(Capsule().fill(Onb.accent))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Rectangle().fill(stressed ? Onb.accent.opacity(0.12) : .clear))
        .overlay(Rectangle().strokeBorder(stressed ? Onb.accent.opacity(0.6) : .clear))
    }
}

/// The app bundle as a draggable tile; dropping it on a System Settings privacy list adds the app.
struct AppTile: View {
    var body: some View {
        HStack(spacing: 8) {
            BrandBadge(size: 28)
            Text(verbatim: "OpenSkydive").font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.primary.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.12)))
        .onDrag { NSItemProvider(object: Bundle.main.bundleURL as NSURL) }
        .help("Drag into the list in System Settings")
    }
}

/// The top edges of the demo window and of the approvals card in the page's coordinate space, and the height of
/// the free space above Continue.
struct PermissionEdges: PreferenceKey, Equatable {
    static let space = "permissions-page"
    var demo: CGFloat?
    var card: CGFloat?
    var room: CGFloat?
    static let defaultValue = PermissionEdges()
    static func reduce(value: inout PermissionEdges, nextValue: () -> PermissionEdges) {
        let next = nextValue()
        value.demo = next.demo ?? value.demo
        value.card = next.card ?? value.card
        value.room = next.room ?? value.room
    }

    /// Reports the view's top edge plus `offset`, or its height, as `edge`.
    static func reader(_ edge: WritableKeyPath<PermissionEdges, CGFloat?>, offset: CGFloat = 0, height: Bool = false) -> some View {
        GeometryReader { geo in
            let frame = geo.frame(in: .named(space))
            Color.clear.preference(key: PermissionEdges.self, value: with(edge, height ? frame.height : frame.minY + offset))
        }
    }

    private static func with(_ edge: WritableKeyPath<PermissionEdges, CGFloat?>, _ y: CGFloat) -> PermissionEdges {
        var edges = PermissionEdges()
        edges[keyPath: edge] = y
        return edges
    }
}
