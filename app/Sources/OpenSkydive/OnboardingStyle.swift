// The onboarding look: one accent from the brand ring (BrandMark.ringColours) for the stage
// (OnboardingBackdrop), pager dashes, the primary capsule button, the feature rows beside each demo and the demo clock.
import SwiftUI

enum Onb {
    static let size = CGSize(width: 1000, height: 660)
    /// The one accent (the brand ring's ember; the Figma OB flow's buttons): main actions, step numbers, progress.
    /// Everything else is white or grey, and green (OnbStatus.green) only says something is set up.
    static let accent = Color(hex: 0xfd6c26)
    static let ember = accent
    static let secondary = Color.white.opacity(0.62)
    static let rowInactive = Color.white.opacity(0.72)
    /// The page headline: plain white, so the accent stays the only colour.
    static let headline = Color.white
    static let title = Font.system(size: 44, weight: .bold)
    /// An opaque backing for controls that sit on the bright glow (the approvals page's Continue and Set up later):
    /// the stage colour lifted a little, so grey text on it stays above 4.5:1 whatever the glow behind does.
    static let glowBacking = Color(hex: 0x1a1a1d)

    /// Translucent white fill over the dark #0B0B0D stage, with an opaque fallback for Reduce Transparency
    /// and a slight boost for Increase Contrast so text stays above 4.5:1.
    static func surfaceFill(_ opacity: Double, reduceTransparency: Bool, highContrast: Bool) -> Color {
        let level = highContrast ? min(0.24, opacity + 0.04) : opacity
        if reduceTransparency {
            return Color(white: 0.043 + level * (1 - 0.043))
        }
        return Color.white.opacity(level)
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255, opacity: opacity)
    }
}

/// Smoothstep from 0 at `a` to 1 at `b`.
func ramp(_ t: Double, _ a: Double, _ b: Double) -> Double {
    let x = min(1, max(0, (t - a) / (b - a)))
    return x * x * (3 - 2 * x)
}

/// A point that eases from key to key: each key is (time, point), times ascending.
func track(_ t: Double, _ keys: [(Double, CGPoint)]) -> CGPoint {
    guard var prev = keys.first else { return .zero }
    for key in keys.dropFirst() {
        if t < key.0 {
            let k = ramp(t, prev.0, key.0)
            return CGPoint(x: prev.1.x + (key.1.x - prev.1.x) * k, y: prev.1.y + (key.1.y - prev.1.y) * k)
        }
        prev = key
    }
    return prev.1
}

/// Seconds into a looping demo of `period` seconds that started at `start`.
func loopTime(_ now: Date, since start: Date, period: Double) -> Double {
    max(0, now.timeIntervalSince(start)).truncatingRemainder(dividingBy: period)
}

/// One dash per page; the current one is longer and bright. A click on a dash goes to its page.
struct PagerDashes: View {
    let count: Int
    @Binding var page: Int
    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<count, id: \.self) { i in
                Capsule()
                    .fill(Color.white.opacity(i == page ? 0.95 : 0.28))
                    .frame(width: i == page ? 28 : 18, height: 4)
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                    .onTapGesture { withAnimation(.easeInOut(duration: 0.45)) { page = i } }
            }
        }
        .animation(.spring(duration: 0.35), value: page)
    }
}

/// The page's main action: a warm capsule with a trailing arrow. `onGlow` gives the disabled state an opaque
/// backing (Onb.glowBacking), not dimmed by the button style, for a button that sits on the bright glow.
struct OnbPrimaryButton: View {
    let title: String
    var wide = false
    var onGlow = false
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Text(title)
                Image(systemName: "arrow.right")
            }
            .font(.system(size: 19, weight: .semibold))
            .foregroundStyle(.white.opacity(enabled ? 1 : 0.55))
            .padding(.horizontal, 32)
            .frame(maxWidth: wide ? .infinity : nil)
            .frame(height: 54)
            .background(Capsule().fill(enabled
                ? AnyShapeStyle(Onb.accent)
                : AnyShapeStyle(onGlow ? Onb.glowBacking : Color.white.opacity(0.1))))
            .overlay(Capsule().strokeBorder(Color.white.opacity(enabled ? 0.28 : (onGlow ? 0.16 : 0.12)), lineWidth: 1))
            .shadow(color: Onb.accent.opacity(enabled ? 0.4 : 0), radius: 18, y: 6)
            .contentShape(Capsule())
        }
        .modifier(OnbButtonStyle(undimmed: onGlow))
        .keyboardShortcut(.defaultAction)
    }
}

/// The plain button style, or for a button on the glow one that leaves a disabled label as drawn: the plain style
/// dims a disabled button as a whole, which would let the glow show through its opaque backing again.
struct OnbButtonStyle: ViewModifier {
    let undimmed: Bool
    func body(content: Content) -> some View {
        if undimmed { content.buttonStyle(Undimmed()) } else { content.buttonStyle(.plain) }
    }

    private struct Undimmed: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.opacity(configuration.isPressed ? 0.85 : 1)
        }
    }
}

/// A line beside a demo: its symbol and text, lit on a glass panel while the demo shows it.
/// A click jumps the demo to that part.
struct FeatureRow<Lead: View>: View {
    let title: String
    let active: Bool
    @ViewBuilder let lead: Lead
    let action: () -> Void
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let highContrast = contrast == .increased
        HStack(spacing: 18) {
            lead.frame(minWidth: 44, alignment: .center)
            Text(title).font(.system(size: 18, weight: .medium)).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(active ? Color.white : (highContrast ? Color.white.opacity(0.85) : Onb.rowInactive))
        .padding(.horizontal, 20)
        .padding(.vertical, 18)
        .background(RoundedRectangle(cornerRadius: 18)
            .fill(active ? Onb.surfaceFill(0.14, reduceTransparency: reduceTransparency, highContrast: highContrast) : .clear)
            .animation(.easeInOut(duration: 0.3), value: active))
        .contentShape(Rectangle())
        .onTapGesture(perform: action)
    }
}

/// The top of a demo page, under the pager dashes: the mark, the headline and its subtitle. It sits
/// above the stage's glow so it always reads; the page's action goes bottom right.
struct OnbHeader: View {
    let title: String
    let subtitle: String

    var body: some View {
        HStack(alignment: .center, spacing: 20) {
            BrandBadge(size: 64)
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(Onb.title).tracking(-1.4).foregroundStyle(Onb.headline)
                Text(subtitle).font(.system(size: 15)).foregroundStyle(Onb.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}
