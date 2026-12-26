// The shortcuts page's rows (OnboardingShortcuts): the launcher as the one row that stands out, with the line
// that asks the user to call it again today, and the voice and stop keys as two small rows under it.
// Mirrors app-win Onboarding/OnboardingWindow.Scenes.cs BuildShortcutsPage.
import SwiftUI

/// The launcher: always highlighted, large keycaps, and "press it again today" in words.
struct LauncherRow: View {
    let keys: [String]
    let display: String
    let action: () -> Void
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                ForEach(Array(keys.enumerated()), id: \.offset) { _, k in
                    Text(k).font(.system(size: 20, weight: .semibold, design: .rounded))
                        .padding(.horizontal, 10).frame(minWidth: 38, minHeight: 38)
                        .background(RoundedRectangle(cornerRadius: 8).fill(Onb.accent.opacity(0.85)))
                }
            }
            Text("Next time today you want to do this, press \(display) to call it.")
                .font(.system(size: 18, weight: .semibold)).foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            Text("Open or close the command bar from any app")
                .font(.system(size: 13)).foregroundStyle(Onb.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .background(RoundedRectangle(cornerRadius: 18)
            .fill(Onb.surfaceFill(0.14, reduceTransparency: reduceTransparency, highContrast: contrast == .increased)))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Onb.accent.opacity(0.55)))
        .contentShape(Rectangle())
        .onTapGesture(perform: action)
    }
}

/// A secondary key: small, never highlighted.
struct MinorKeyRow: View {
    let title: String
    let keys: [String]
    let action: () -> Void

    var body: some View {
        HStack(spacing: 14) {
            KeyChip(keys: keys).fixedSize().frame(width: 104, alignment: .leading)
            Text(title).font(.system(size: 13)).foregroundStyle(Onb.rowInactive)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.vertical, 4)
        .contentShape(Rectangle())
        .onTapGesture(perform: action)
    }
}
