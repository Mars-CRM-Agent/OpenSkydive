// The credits strip under the command bar's status row (CreditsWatch): below half of the plan's credits it says how
// much is left and offers "Top up" (checkout for the plan in the browser) and "Plans" (the plans sheet). The cross
// hides it until the next step down (a fifth, a twentieth, used up) or the next purchase.
import SwiftUI

struct CreditsStrip: View {
    @ObservedObject var watch: CreditsWatch

    var body: some View {
        if let left = watch.left {
            HStack(spacing: Pill.spacing) {
                CreditsRing(share: left)
                Text(watch.free ? Self.freeLabel(watch.status.freeCredits) : Self.label(left, trial: watch.status.plan == "trial"))
                    .lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 0)
                if watch.free {
                    capsule(String(ui: "Sign in"), action: watch.openAccount)
                        .help("Sign in to get the free trial: 2,000 credits for 30 days")
                } else {
                    Button(String(ui: "Plans")) { watch.openPlans() }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .help("See every plan and what each adds")
                    topUp
                }
                Button(action: watch.dismiss) {
                    Image(systemName: "xmark").imageScale(.small).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help("Hide until fewer credits are left")
            }
            .padding(.trailing, -8) // the filled button sits as close to the capsule's end as the mic disc in the bar
            .frame(maxWidth: Pill.width - 2 * Pill.inset)
            .pill()
            .task { await watch.loadPlans() }
            .transition(.opacity)
        }
    }

    private var topUp: some View {
        capsule(String(ui: "Top up"), action: watch.topUp).help(topUpHelp)
    }

    /// The strip's main button: a white capsule with dark text.
    private func capsule(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Color.black.opacity(0.85))
                .padding(.horizontal, 14)
                .frame(height: 28)
                .background(Capsule().fill(Color.white))
                .opacity(watch.busy ? 0.6 : 1)
        }
        .buttonStyle(.plain)
    }

    /// "120 free credits left" or "Free credits used up" (signed out; rounded down, so it never overstates).
    static func freeLabel(_ c: AccountStatus.Credits?) -> String {
        let left = Int(max(0, (c?.limit ?? 0) - (c?.used ?? 0)).rounded(.down))
        return left <= 0 ? String(ui: "Free credits used up · sign in to keep going") : String(ui: "\(left) free credits left")
    }

    private var topUpHelp: String {
        guard let p = watch.topUpPlan, let credits = p.credits else { return String(ui: "Buy more credits in the browser") }
        return String(ui: "Buy \(p.name) (\(PlanCurrency.price(p))): adds \(creditCount(credits)) credits to what you have left")
    }

    /// "45% of credits left", "45% of free trial credits left", or "Credits used up". Rounded down, so it never overstates.
    static func label(_ share: Double, trial: Bool) -> String {
        let pct = Int((share * 100).rounded(.down))
        if pct <= 0 { return String(ui: "Credits used up · hosted models paused") }
        return trial ? String(ui: "\(pct)% of free trial credits left") : String(ui: "\(pct)% of credits left")
    }
}

/// A small ring: the share of credits left, drawn clockwise from the top.
struct CreditsRing: View {
    let share: Double

    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.22), lineWidth: 2.5)
            Circle().trim(from: 0, to: max(0.02, share))
                .stroke(share < 0.2 ? Color.orange : Color.primary, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .frame(width: 16, height: 16)
    }
}
