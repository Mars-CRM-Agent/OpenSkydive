// The look and motion of the purchase page (AccountPlansSheet): the website's pricing colours (site/style.css,
// site/pricing.css) in light and dark, and the web purchase page's curves. Reduce Motion turns every animation off.
import SwiftUI

struct PurchaseStyle {
    let dark: Bool
    init(_ scheme: ColorScheme) { dark = scheme == .dark }

    static let amber = Color(hex: 0xeab308), orange = Color(hex: 0xff7a2f)
    static let action = LinearGradient(colors: [amber, orange], startPoint: .leading, endPoint: .trailing)
    var stage: Color { Color(hex: dark ? 0x0b0b0c : 0xffffff) }
    var panel: Color { Color(hex: dark ? 0x141416 : 0xffffff) }
    var line: Color { dark ? .white.opacity(0.09) : Color(hex: 0x111114, opacity: 0.1) }
    var chip: Color { dark ? .white.opacity(0.08) : Color(hex: 0x111114, opacity: 0.05) }
    var chipOn: Color { dark ? .white.opacity(0.14) : Color(hex: 0x111114, opacity: 0.09) }
    var text: Color { Color(hex: dark ? 0xf4f2f0 : 0x141416) }
    var muted: Color { Color(hex: dark ? 0xa3a0a6 : 0x5d5a61) }
    var accent: Color { Color(hex: dark ? 0xff7a2f : 0xd4561a) }
    var danger: Color { Color(hex: dark ? 0xff6b61 : 0xd92d20) }
    var done: Color { Color(hex: dark ? 0x3ccf7f : 0x1f9d55) }
}

enum PurchaseMotion {
    /// Content that enters: 360 ms, the Mars CRM sheet curve.
    static let enterSeconds = 0.36
    static let enter = Animation.timingCurve(0.22, 1, 0.36, 1, duration: enterSeconds)
    /// Content that leaves before the next comes in.
    static let leaveSeconds = 0.12
    static let leave = Animation.easeOut(duration: leaveSeconds)
    /// A choice that moves between places: 280 ms, the tab indicator's curve.
    static func move(_ seconds: Double = 0.28) -> Animation { .timingCurve(0.32, 0.72, 0, 1, duration: seconds) }
}

/// New words in the same place: they replace the old ones at once and settle from a third of their ink, so no frame
/// shows both or neither.
private struct PurchaseRefresh<Value: Equatable>: ViewModifier {
    let value: Value
    let from: CGSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func body(content: Content) -> some View {
        content.contentTransition(.identity).transaction(value: value) { $0.animation = nil }
            .keyframeAnimator(initialValue: 1.0, trigger: value) { view, at in
                let p = reduceMotion ? 1 : at
                view.opacity(0.35 + 0.65 * p).offset(x: from.width * (1 - p), y: from.height * (1 - p))
            } keyframes: { _ in
                MoveKeyframe(0)
                LinearKeyframe(1, duration: 0.28, timingCurve: .bezier(startControlPoint: UnitPoint(x: 0.32, y: 0.72), endControlPoint: UnitPoint(x: 0, y: 1)))
            }
    }
}

extension View {
    func purchaseRefresh<Value: Equatable>(_ value: Value, from: CGSize = CGSize(width: 0, height: 6)) -> some View {
        modifier(PurchaseRefresh(value: value, from: from))
    }
}

/// The plan rail. The indicator's leading edge arrives first and the trailing edge follows (Mars CRM's tabs).
struct PurchaseTabs: View {
    let plans: [AccountPlan]
    let selected: String
    let onSelect: (String) -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var left: CGFloat?
    @State private var right: CGFloat?

    private var index: Int { plans.firstIndex { $0.id == selected } ?? 0 }

    var body: some View {
        let style = PurchaseStyle(scheme), count = CGFloat(max(1, plans.count))
        GeometryReader { g in
            let step = (g.size.width - 6) / count
            Capsule().fill(style.chipOn)
                .padding(.leading, 3 + step * (left ?? CGFloat(index)))
                .padding(.trailing, 3 + step * (right ?? count - 1 - CGFloat(index)))
                .padding(.vertical, 3)
            HStack(spacing: 0) {
                ForEach(plans) { p in
                    Button { onSelect(p.id) } label: {
                        Text(verbatim: p.name).font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(p.id == selected ? style.text : style.muted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(p.id == selected ? .isSelected : [])
                    .accessibilityIdentifier("plan-\(p.id)")
                }
            }
            .padding(3)
        }
        .frame(height: 38)
        .overlay(Capsule().strokeBorder(style.line))
        .onChange(of: index) { old, new in slide(from: old, to: new, last: Int(count) - 1) }
    }

    private func slide(from old: Int, to new: Int, last: Int) {
        guard !reduceMotion else { left = CGFloat(new); right = CGFloat(last - new); return }
        left = CGFloat(old); right = CGFloat(last - old)
        let first = PurchaseMotion.move(0.22), second = PurchaseMotion.move(0.36).delay(0.045)
        withAnimation(new > old ? second : first) { left = CGFloat(new) }
        withAnimation(new > old ? first : second) { right = CGFloat(last - new) }
    }
}

/// The page's one main button: the website's amber-to-orange pill. `quiet` is the second choice beside the free trial.
struct PurchaseButton: View {
    let title: String
    var quiet = false
    var busy = false
    var height: CGFloat = 44
    let action: () -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        let style = PurchaseStyle(scheme)
        Button(action: action) {
            HStack(spacing: 8) {
                if busy { ProgressView().controlSize(.small).tint(quiet ? style.text : .white) }
                Text(verbatim: title).font(.system(size: 15, weight: .semibold))
            }
            .purchaseRefresh(title)
            .foregroundStyle(quiet ? style.text : .white)
            .frame(maxWidth: .infinity).frame(height: height)
            .background { if quiet { Capsule().fill(style.chip) } else { Capsule().fill(PurchaseStyle.action) } }
            .contentShape(Capsule())
        }
        .buttonStyle(PurchasePress())
        .shadow(color: quiet || !enabled ? .clear : PurchaseStyle.orange.opacity(0.35), radius: 12, y: 6)
        .opacity(enabled || busy ? 1 : 0.5)
    }
}

private struct PurchasePress: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.985 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: configuration.isPressed)
    }
}
