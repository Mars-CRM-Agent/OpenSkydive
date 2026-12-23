// The purchase page: one plan at a time in the website's pricing look, with the plan and the payment way chosen in the
// page, one main button, and checkout in the browser. While the service watches the order the page waits, then shows
// that it was paid. The free trial comes first (report openskydive-paid-user-20261218: the first buyers paid without
// knowing it existed): signed out, the main button starts it; during the trial the page shows the credits left and the
// end date, the main button keeps using it, and the plan says how many credits it adds to what is left.
import SwiftUI

/// Prices in yuan for a Mac set to mainland China, else in US dollars.
enum PlanCurrency {
    static var code: String {
        if let override = ProcessInfo.processInfo.environment["OPENSKYDIVE_CURRENCY"]?.uppercased(),
           override == "CNY" || override == "USD" { return override }
        return Locale.current.region?.identifier == "CN" ? "CNY" : "USD"
    }

    static func price(_ p: AccountPlan) -> String {
        if code == "CNY", let cny = p.cny { return "¥" + trim(cny) }
        return "$" + trim(p.usd)
    }

    private static func trim(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }
}

/// A credit amount as the user reads it: whole, grouped (2,000), rounded down so "left" never overstates.
func creditCount(_ v: Double) -> String { Int(v.rounded(.down)).formatted(.number.locale(AppLanguage.locale)) }

struct AccountPlansSheet: View {
    @ObservedObject var model: AccountModel
    /// The plan the page opens on (scripted captures: `--show plans --pick-plan pro`).
    var initialPickPlan: String? = nil
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var plans: [AccountPlan] = []
    @State private var livePlans = false
    @State private var cnyMethods: [String] = []
    @State private var picked: String?
    @State private var direction: CGFloat = 1
    @State private var method: PurchaseMethod?
    @State private var opening = false
    @State private var failure: String?
    /// The checkout this page opened: nil while choosing.
    @State private var checkout: Checkout?

    private struct Checkout { let plan: String; let url: URL; let paidBefore: String?; var result = PurchaseResult.Kind.waiting }

    private var style: PurchaseStyle { PurchaseStyle(scheme) }
    /// Before sign-in, or while the trial still has credits: the trial is the main choice.
    private var trialFirst: Bool { !model.status.signedIn || model.status.trialCreditsLeft != nil }
    private var plan: AccountPlan? { plans.first { $0.id == picked } ?? plans.first { $0.id == opensOn } ?? plans.first }
    /// Pro, as the website; the next plan up for someone who already has Pro.
    private var opensOn: String { model.status.plan == "pro" ? "max" : "pro" }

    /// WeChat Pay only when the live server offers it. US dollars name no way: Stripe offers its own list.
    private var methods: [PurchaseMethod] {
        guard PlanCurrency.code == "CNY" else { return [.card] }
        return livePlans && cnyMethods.contains("wechat_pay") ? [.wechat_pay, .alipay] : [.alipay]
    }
    private var chosen: PurchaseMethod { method.flatMap { methods.contains($0) ? $0 : nil } ?? methods[0] }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            header
            if let checkout { result(checkout).transition(swap) } else { choice.transition(swap) }
        }
        .padding(24)
        .frame(width: 480)
        .fixedSize(horizontal: false, vertical: true)
        .background(style.stage)
        .animation(reduceMotion ? nil : PurchaseMotion.enter, value: checkout?.result)
        .animation(reduceMotion ? nil : PurchaseMotion.enter, value: failure)
        .task { await load() }
        .onChange(of: model.watchingPayment) { _, watching in if !watching { settle() } }
    }

    private var swap: AnyTransition { reduceMotion ? .identity : .asymmetric(insertion: .offset(y: 12).combined(with: .opacity), removal: .opacity) }

    private var header: some View {
        HStack(spacing: 10) {
            BrandBadge(size: 26)
            Text("Choose a plan").font(.system(size: 17, weight: .semibold)).foregroundStyle(style.text)
            Spacer()
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(style.muted)
                    .frame(width: 28, height: 28).background(style.chip, in: Circle())
            }
            .buttonStyle(.plain).keyboardShortcut(.cancelAction).focusEffectDisabled().accessibilityLabel(Text("Close"))
        }
    }

    // MARK: Choosing

    @ViewBuilder private var choice: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let plan, model.loaded { // the status decides whether the trial comes first
                trial.purchaseRise(0)
                PurchaseTabs(plans: plans, selected: plan.id, onSelect: pick).purchaseRise(1)
                PurchasePlanCard(plan: plan, trialCredits: model.status.trialCreditsLeft, smallest: isSmallest(plan), direction: direction)
                    .purchaseRise(2)
                PurchaseMethods(methods: methods, selected: chosen) { method = $0 }.purchaseRise(3)
                VStack(spacing: 10) {
                    if let failure { banner(failure).transition(swap) }
                    buyButton(plan)
                    Text("30-day plan, no auto-renewal").font(.system(size: 12)).foregroundStyle(style.muted)
                }
                .purchaseRise(4)
            } else if let failure {
                banner(failure)
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 360)
            }
        }
        .disabled(opening)
    }

    private func isSmallest(_ p: AccountPlan) -> Bool { (p.credits ?? 0) <= (plans.compactMap(\.credits).min() ?? 0) }

    private func pick(_ id: String) {
        let from = plans.firstIndex { $0.id == plan?.id } ?? 0, to = plans.firstIndex { $0.id == id } ?? 0
        direction = to >= from ? 1 : -1
        failure = nil
        withAnimation(reduceMotion ? nil : PurchaseMotion.move()) { picked = id }
    }

    private func buyButton(_ p: AccountPlan) -> some View {
        let current = model.status.plan == p.id
        let title = opening ? String(ui: "Opening the payment page…") : current ? String(ui: "Current plan")
            : model.status.signedIn ? String(ui: "Pay \(PlanCurrency.price(p))") : String(ui: "Buy")
        // While the trial is the main choice, buying is the second one.
        return PurchaseButton(title: title, quiet: trialFirst, busy: opening) { buy(p) }
            .disabled(current || opening).accessibilityIdentifier("purchase-pay")
    }

    private func banner(_ text: String) -> some View {
        Text(verbatim: text).font(.system(size: 13)).foregroundStyle(style.danger).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
            .background(style.danger.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    /// The trial box: how to start it, or what is left of it. Nothing once it is used up or a plan was bought.
    @ViewBuilder private var trial: some View {
        if !model.status.signedIn {
            trialBox(title: String(ui: "Try it free first"),
                     detail: String(ui: "New accounts get 2,000 free credits for the hosted models, for 30 days. No payment needed: sign in and start."),
                     button: model.waiting ? String(ui: "Waiting for the browser…") : String(ui: "Start free trial")) {
                Task { await model.signIn() }
            }
        } else if let left = model.status.trialCreditsLeft {
            let end = model.status.planEndsAt.map { String($0.prefix(10)) } ?? "—"
            trialBox(title: String(ui: "Free trial: \(creditCount(left)) credits left"),
                     detail: String(ui: "Your trial ends \(end). Buying a plan now adds its credits to what you have left; the plan then runs 30 days from today."),
                     button: String(ui: "Keep using the free trial")) {
                if !model.status.useHosted { Task { await model.run { try await model.client.useHosted(true) } } }
                dismiss()
            }
        }
    }

    private func trialBox(title: String, detail: String, button: String, action: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "gift.fill").font(.system(size: 15)).foregroundStyle(style.accent)
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: title).font(.system(size: 14, weight: .semibold)).foregroundStyle(style.text)
                    Text(verbatim: detail).font(.system(size: 12)).foregroundStyle(style.muted).fixedSize(horizontal: false, vertical: true)
                }
            }
            PurchaseButton(title: button, action: action).disabled(model.waiting)
        }
        .padding(16)
        .background(PurchaseStyle.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    // MARK: After checkout opened

    private func result(_ c: Checkout) -> some View {
        let name = plans.first { $0.id == c.plan }?.name ?? c.plan
        return VStack(spacing: 10) {
            switch c.result {
            case .waiting:
                PurchaseResult(kind: .waiting, title: String(ui: "Waiting for your \(name) payment. The plan switches on by itself once it is paid."))
                PurchaseButton(title: String(ui: "Open the payment page again")) { NSWorkspace.shared.open(c.url) }
                Button("Choose another plan") { checkout = nil }.buttonStyle(.plain).foregroundStyle(style.muted).padding(.top, 4)
            case .paid:
                PurchaseResult(kind: .paid, title: String(ui: "Payment received: \(name) is active.")).id("paid")
                PurchaseButton(title: String(ui: "Done")) { dismiss() }
            case .expired:
                PurchaseResult(kind: .expired, title: String(ui: "This order passed its payment deadline. Choose a plan again.")).id("expired")
                PurchaseButton(title: String(ui: "Choose a plan again")) { checkout = nil }
            }
        }
    }

    /// The service stopped watching: the order was paid, or it expired. An order still pending keeps the page waiting.
    private func settle() {
        guard let c = checkout, c.result == .waiting, model.status.pendingOrder == nil else { return }
        let paid = model.status.paidOrder.map { $0.orderNo != c.paidBefore } ?? false
        checkout?.result = paid ? .paid : .expired
    }

    // MARK: Service calls

    private func load() async {
        do {
            let r = try await model.client.plans()
            livePlans = r.live ?? false
            cnyMethods = r.cnyMethods ?? []
            if picked == nil { picked = initialPickPlan }
            plans = r.plans
        } catch { failure = error.localizedDescription }
    }

    private func buy(_ p: AccountPlan) {
        guard model.status.signedIn else { Task { await model.signIn() }; return }
        guard !opening else { return }
        opening = true
        failure = nil
        let paidBefore = model.status.paidOrder?.orderNo
        // The service takes a method only where there is a choice: yuan with WeChat Pay on offer.
        let way = methods.count > 1 ? chosen.rawValue : nil
        Task {
            defer { opening = false }
            do {
                let url = try await model.client.checkoutURL(plan: p.id, currency: PlanCurrency.code, method: way)
                NSWorkspace.shared.open(url)
                model.error = nil
                checkout = Checkout(plan: p.id, url: url, paidBefore: paidBefore)
                Task { await model.watchPayment() }
            } catch { failure = error.localizedDescription }
        }
    }
}
