// The payment question in the command bar (docs/payment-consent.md): while the service holds a payment step, the
// input field's place shows the sentence that is also spoken, and the Voice and Agent capsules become Agree and
// Decline. Nothing else in the bar moves; answering puts the field and the capsules back.
import SwiftUI

/// One payment step the service holds until the user answers (the `consent` event).
struct PaymentConsent: Equatable {
    let id: String
    let runID: String?
    /// The sentence to show, the same one that is spoken, in the language of the task.
    let text: String
    /// Spoken answers are off for this question (the service could not judge other words, or asked again too often):
    /// the line under it says to use the buttons.
    var buttonsOnly = false
    /// Set after a spoken yes: the amount to say or click (ConsentStep.swift).
    var step: AmountStep? = nil
}

/// The question in the input field's place: one line in the field's type, two smaller lines when it is longer, so
/// the amount and the payee are never cut.
struct ConsentNotice: View {
    let text: String
    var buttonsOnly = false

    var body: some View {
        if buttonsOnly {
            // Spoken answers are off: the question in the smaller type, and under it what to do.
            // One line when it fits, else two smaller ones: the amount and the payee are never cut, the hint never pushed out.
            VStack(alignment: .leading, spacing: 1) {
                ViewThatFits(in: .horizontal) {
                    Text(text).font(.system(size: 14, weight: .semibold)).lineLimit(1).fixedSize()
                    Text(text).font(.system(size: 12.5, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.85)
                        .fixedSize(horizontal: false, vertical: true)
                }
                // The buttons' own words, whatever they say (Agree and Decline now; another title later).
                Text("Tap \(String(ui: "Agree")) or \(String(ui: "Decline"))").font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.85))
                    .lineLimit(1).accessibilityIdentifier("consentButtonsOnly")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("consentNotice")
        } else {
            ViewThatFits(in: .horizontal) {
                Text(text).font(.system(size: 17, weight: .semibold)).lineLimit(1).fixedSize()
                Text(text).font(.system(size: 14, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.8)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("consentNotice")
        }
    }
}

/// Agree and Decline, equally wide, in the place of the Voice and Agent capsules. Agree is the one light capsule in
/// the row; Decline keeps the bar's dark glass. Neither has a key equivalent: Return and Esc never agree.
struct ConsentButtons: View {
    let answer: (Bool) -> Void
    /// In the amount step Agree reads Pay: the click that pays.
    var paying = false
    /// A faint inner edge on Agree, so the white capsule still shows its shape over a white window; over a wallpaper
    /// it is barely seen. Drawn inside the capsule, so the size does not change (founder 2026-12-25).
    static let agreeEdge = Color.black.opacity(0.16)

    var body: some View {
        HStack(spacing: Pill.gap) {
            Button { answer(true) } label: {
                label("checkmark", paying ? "Pay" : "Agree")
                    .foregroundStyle(Color.black.opacity(0.88))
                    .background(Capsule().fill(.white))
                    .overlay(Capsule().strokeBorder(Self.agreeEdge, lineWidth: 1))
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .help("Allow this one action")
            .accessibilityIdentifier("consentAgree")
            Button { answer(false) } label: {
                label("xmark", "Decline")
                    .contentShape(Capsule())
                    .consentBacking(true, in: Capsule())
                    .darkGlass(in: Capsule())
            }
            .buttonStyle(.plain)
            .help("Do not do it, and stop the task")
            .accessibilityIdentifier("consentDecline")
        }
        .frame(maxWidth: .infinity)
    }

    private func label(_ symbol: String, _ title: LocalizedStringKey) -> some View {
        HStack(spacing: Pill.spacing) {
            Image(systemName: symbol)
            Text(title).lineLimit(1).minimumScaleFactor(0.7)
        }
        .font(Pill.font)
        .padding(.horizontal, Pill.inset)
        .frame(maxWidth: .infinity)
        .frame(height: Pill.height)
    }
}

extension View {
    /// Over a light wallpaper or a white window the bar's glass turns pale (in the dark appearance too), and white text
    /// on it falls to about 1.8:1. While a question waits, the question line and Decline get a dark fill over the glass,
    /// so a payment or deletion question reads at well over 4.5:1 whatever is behind it. Other states keep the glass.
    func consentBacking<S: Shape>(_ on: Bool, in shape: S) -> some View {
        background { if on { shape.fill(Color(white: 0.16, opacity: 0.86)) } }
    }
}
