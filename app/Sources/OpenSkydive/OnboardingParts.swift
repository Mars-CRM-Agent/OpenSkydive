// Small pieces the sign-in and first-task pages share with the others: the free-trial pill, a compact action
// pill, a quiet text link under the main action, and the translucent card the right-hand columns sit in.
// They mirror the Windows onboarding (app-win Onboarding/OnboardingWindow.Parts.cs) so both look alike.
import SwiftUI

/// "30-day free trial · …": a neutral capsule with white text and a gift mark (the card fill and rim of OnbCard).
struct TrialPill: View {
    let title: String
    var symbol = "gift.fill"

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: symbol).font(.system(size: 11, weight: .bold))
            Text(title).font(.system(size: 12, weight: .semibold)).lineLimit(1)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 12)
        .frame(height: 28)
        .background(Capsule().fill(Color.white.opacity(0.1)))
        .overlay(Capsule().strokeBorder(Color.white.opacity(0.18)))
        .fixedSize()
    }
}

/// A compact action inside a card: Try, Retry, Open Settings.
struct ActionPill: View {
    let title: String
    var accent = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 12)
                .frame(height: 30)
                .background(Capsule().fill(accent ? Onb.accent : Color.white.opacity(0.1)))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .fixedSize()
    }
}

/// The quiet way out under a page's main action: Skip for now, Set up later. `backed` puts the text on a small
/// opaque capsule (Onb.glowBacking) for a link that sits on the bright glow; its frame and place stay the same.
struct SecondaryLink: View {
    let title: String
    var fill = true
    var size: CGFloat = 14
    var height: CGFloat = 34
    var backed = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.system(size: size, weight: .medium)).foregroundStyle(Onb.secondary)
                .padding(.horizontal, backed ? 16 : 0)
                .frame(height: backed ? height - 4 : nil)
                .background { if backed { Capsule().fill(Onb.glowBacking) } }
                .overlay { if backed { Capsule().strokeBorder(Color.white.opacity(0.12)) } }
                .frame(maxWidth: fill ? .infinity : nil, alignment: fill ? .center : .leading)
                .frame(height: height).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// The translucent rounded card of the two-column pages.
struct OnbCard<Content: View>: View {
    var padding: CGFloat = 18
    @ViewBuilder let content: Content

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.07)))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Color.white.opacity(0.1)))
    }
}

/// A two-line headline block for the two-column pages (sign-in, approvals).
struct OnbColumnHeader: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.system(size: 36, weight: .bold)).tracking(-1.2)
                .foregroundStyle(Onb.headline).lineLimit(2).minimumScaleFactor(0.8)
            Text(subtitle).font(.system(size: 14)).foregroundStyle(Onb.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Green is kept only for "set up" states: signed in, a permission granted, a first task done.
enum OnbStatus {
    static let green = Color(hex: 0x5fd88a)
}

/// "‹ Back" at the top left, beside the window buttons: one page back, from the second page on.
struct OnbBackButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: "chevron.left").font(.system(size: 12, weight: .bold))
                Text("Back").font(.system(size: 13, weight: .medium))
            }
            .foregroundStyle(.white.opacity(0.85))
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(Capsule().fill(Color.white.opacity(0.08)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("onboarding-back")
    }
}
