// The second step of a payment agreed to by voice (src/consent/step.js): the box shows the amount large and asks the
// user to say it or click Pay, with the seconds left. Nothing is read aloud here: the question already named the
// amount, and its echo must never answer. A different or unclear amount asks again on the hint line.
import SwiftUI

/// The `consent_step` event: the amount as the question said it, whether it can be said (false: click only), when the
/// step ends, and why the last words did not confirm it.
struct AmountStep: Equatable {
    let amount: String?
    let voice: Bool
    let until: Date
    let retry: String?
}

/// In the input field's place during the step: the amount, then one smaller line with the hint and the seconds left.
struct AmountNotice: View {
    let step: AmountStep

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(step.amount ?? String(ui: "Check the amount on screen"))
                    .font(.system(size: step.amount == nil ? 15 : 22, weight: .bold)).monospacedDigit().lineLimit(1).fixedSize()
                    .accessibilityIdentifier("consentAmount")
                Text(hint).font(.system(size: 13, weight: .medium)).foregroundStyle(.primary) // white like the question line: it says what to do
                    .lineLimit(2).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("consentStepHint")
                Spacer(minLength: 4)
                Text(String(format: String(ui: "%lld s"), Int64(max(0, step.until.timeIntervalSince(context.date).rounded(.up)))))
                    .font(.system(size: 13, weight: .semibold)).monospacedDigit().foregroundStyle(.primary.opacity(0.85))
                    .accessibilityIdentifier("consentStepSeconds")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var hint: String {
        switch step.retry {
        case "different": return String(ui: "That amount doesn't match. Say it again, or click Pay")
        case "unclear", "alone", "early": return String(ui: "Say only the amount, or click Pay")
        case "click": return String(ui: "Click Pay to confirm this amount")
        default: return step.voice ? String(ui: "Say the amount, or click Pay") : String(ui: "Click Pay to confirm this amount")
        }
    }
}
