// The purchase page: one plan at a time in the website's pricing look, with the plan and the payment way chosen in the
// page, one main button, and checkout in the browser. While the service watches the order the page waits, then shows
// that it was paid. The free trial comes first (report openskydive-paid-user-20261218: the first buyers paid without
// knowing it existed): signed out, the main button starts it; during the trial the page shows the credits left and the
// end date, the main button keeps using it, and the plan says how many credits it adds to what is left.
import SwiftUI

/// A credit amount as the user reads it: whole, grouped (2,000), rounded down so "left" never overstates.
func creditCount(_ v: Double) -> String { Int(v.rounded(.down)).formatted(.number.locale(AppLanguage.locale)) }

struct AccountPlansSheet: View {
    @ObservedObject var model: AccountModel
    /// The plan the page opens on (scripted captures: `--show plans --pick-plan pro`).
    var initialPickPlan: String? = nil
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Stand-ins until the service answers, drawn redacted: the page opens at its full height.
    @State private var plans = Self.standIns
    @State private var ready = false
    @State private var livePlans = false
    @State private var cnyMethods: [String] = []
    @State private var picked: String?
    @State private var direction: CGFloat = 1
    @State private var method: PurchaseMethod?
    @State private var opening = false
    @State private var failure: String?
    /// The checkout this page opened: nil while choosing.
    @State private var checkout: Checkout?
    /// The step on the page and whether it shows: a step leaves before the next one comes in.
    @State private var step = Step.choice
    @State private var lit = true
    /// The height of the choosing step. The steps after it keep it, so the window and the button stay where they are.
    @State private var room: CGFloat = 0
    /// The first real content takes its place without moving.
    @State private var settled = false

    private enum Step { case choice, result, unavailable }
    private struct Checkout { let plan: String; let url: URL; let paidBefore: String?; var result = PurchaseResult.Kind.waiting }
    private static let standIns = [("starter", "Starter"), ("pro", "Pro"), ("max", "Max")].map {
        AccountPlan(id: $0.0, name: $0.1, usd: 100, cny: 100, period: nil, credits: 1000, features: nil)
    }

    private var style: PurchaseStyle { PurchaseStyle(scheme) }
    /// Before sign-in, or while the trial still has credits: the trial is the main choice.
    private var trialFirst: Bool { !model.status.signedIn || model.status.trialCreditsLeft != nil }
    private var plan: AccountPlan? { plans.first { $0.id == picked } ?? plans.first { $0.id == opensOn } ?? plans.first }
    /// Pro, as the website; the next plan up for someone who already has Pro.
    private var opensOn: String { model.status.plan == "pro" ? "max" : "pro" }

    /// WeChat Pay only when the live server offers it. US dollars name no way: Stripe offers its own list.
    private var methods: [PurchaseMethod] {
        guard PlanCurrency.code == "CNY" else { return [.card] }
        return !ready || (livePlans && cnyMethods.contains("wechat_pay")) ? [.wechat_pay, .alipay] : [.alipay]
    }
    private var chosen: PurchaseMethod { method.flatMap { methods.contains($0) ? $0 : nil } ?? methods[0] }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            header
            Group {
                switch step {
                case .choice: choice.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
                case .result: if let checkout { result(checkout).frame(height: room) }
                case .unavailable: PurchaseNotice(text: failure, tint: style.danger)
                }
            }
            .transition(.identity)
            .opacity(lit ? 1 : 0)
            // The main button is one view through every step: only its words change.
            if step != .unavailable { foot }
        }
        .padding(24)
        .frame(width: 480)
        .fixedSize(horizontal: false, vertical: true)
        .purchaseWindow(opening: 676, ready: known || step == .unavailable)
        .background(style.stage)
        .task { await load() }
        .onChange(of: model.watchingPayment) { _, watching in if !watching { settle() } }
    }

    /// The old step fades out, then the new one fades in.
    private func turn(to next: Step, _ change: @escaping () -> Void = {}) {
        guard !reduceMotion else { change(); step = next; return }
        withAnimation(PurchaseMotion.leave) { lit = false }
        DispatchQueue.main.asyncAfter(deadline: .now() + PurchaseMotion.leaveSeconds) {
            withAnimation(PurchaseMotion.enter) { change(); step = next; lit = true }
        }
    }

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

    /// The plans and the account are here; the account decides whether the trial comes first.
    private var known: Bool { ready && model.loaded }
    private var dense: Bool { known && trialFirst }

    private var choice: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The trial box makes the page taller: closer rows keep it on a 13-inch screen.
            VStack(alignment: .leading, spacing: dense ? 12 : 16) {
                if known { trial }
                if let plan {
                    PurchaseTabs(plans: plans, selected: plan.id, onSelect: pick).purchaseRefresh(known)
                    PurchasePlanCard(plan: plan, trialCredits: model.status.trialCreditsLeft, smallest: isSmallest(plan), direction: direction)
                    PurchaseMethods(methods: methods, selected: chosen, row: dense ? 50 : 56) { method = $0 }.purchaseRefresh(known)
                }
            }
            .redacted(reason: known ? [] : .placeholder)
            .accessibilityHidden(!known)
            PurchaseNotice(text: switchNote, tint: style.accent, opening: !settled)
        }
        .allowsHitTesting(known && !opening)
        .animation(reduceMotion || !settled ? nil : PurchaseMotion.enter, value: [trialFirst, model.status.signedIn])
        .onChange(of: known, initial: true) { _, now in if now { DispatchQueue.main.async { settled = true } } }
    }

    /// The main button and the line under it: what the plan is, why the payment page did not open, or the way back.
    private var foot: some View {
        VStack(spacing: 10) {
            mainButton
            ZStack {
                if step == .result {
                    Button("Choose another plan") { turn(to: .choice) { checkout = nil } }.buttonStyle(.plain)
                        .opacity(checkout?.result == .waiting ? 1 : 0).disabled(checkout?.result != .waiting)
                } else if let failure {
                    Label { Text(verbatim: failure) } icon: { Image(systemName: "exclamationmark.circle.fill") }
                        .labelStyle(.titleAndIcon).font(.system(size: 13, weight: .medium)).foregroundStyle(style.danger)
                        .accessibilityIdentifier("purchase-failure")
                } else {
                    Text("30-day plan, no auto-renewal")
                }
            }
            .font(.system(size: 12)).foregroundStyle(style.muted).frame(minHeight: 18)
            .purchaseRefresh("\(step) \(failure ?? "")")
        }
    }

    /// Another plan replaces the one that runs (the website's order says the same): its days left are not kept. The
    /// free trial, the same plan and a plan that ended lose nothing.
    private var switchNote: String? {
        guard model.loaded, let id = model.status.plan, id != "trial", let plan, plan.id != id,
              let ends = model.status.planEndsAt.flatMap(Self.date) else { return nil }
        let days = Int((ends.timeIntervalSinceNow / 86_400).rounded(.up))
        guard days > 0 else { return nil }
        let name = plans.first { $0.id == id }?.name ?? id.capitalized
        return days == 1 ? String(ui: "Switching plans starts a new 30 days today; the 1 day left on \(name) is not kept.")
            : String(ui: "Switching plans starts a new 30 days today; the \(days) days left on \(name) are not kept.")
    }

    private static func date(_ iso: String) -> Date? {
        let exact = ISO8601DateFormatter()
        exact.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return exact.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    private func isSmallest(_ p: AccountPlan) -> Bool { (p.credits ?? 0) <= (plans.compactMap(\.credits).min() ?? 0) }

    private func pick(_ id: String) {
        let from = plans.firstIndex { $0.id == plan?.id } ?? 0, to = plans.firstIndex { $0.id == id } ?? 0
        direction = to >= from ? 1 : -1
        failure = nil
        picked = id
    }

    private var mainButton: some View {
        var title = String(ui: "Buy"), usable = true, quiet = false
        var action: () -> Void = { if let plan { buy(plan) } }
        if step == .result, let checkout {
            switch checkout.result {
            case .waiting: title = String(ui: "Open the payment page again"); action = { NSWorkspace.shared.open(checkout.url) }
            case .paid: title = String(ui: "Done"); action = { dismiss() }
            case .expired: title = String(ui: "Choose a plan again"); action = { turn(to: .choice) { self.checkout = nil } }
            }
        } else {
            let current = model.status.plan == plan?.id
            title = opening ? String(ui: "Opening the payment page…") : current ? String(ui: "Current plan")
                : model.status.signedIn ? String(ui: "Pay \(plan.map(PlanCurrency.price) ?? "")") : String(ui: "Buy")
            usable = !current
            quiet = trialFirst // while the trial is the main choice, buying is the second one
        }
        let loading = step == .choice && !known
        return PurchaseButton(title: title, quiet: quiet, busy: opening, action: action)
            .redacted(reason: loading ? .placeholder : []).allowsHitTesting(!loading)
            .disabled(!usable).accessibilityIdentifier("purchase-pay")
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
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "gift.fill").font(.system(size: 15)).foregroundStyle(style.accent)
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: title).font(.system(size: 14, weight: .semibold)).foregroundStyle(style.text)
                    Text(verbatim: detail).font(.system(size: 12)).foregroundStyle(style.muted).fixedSize(horizontal: false, vertical: true)
                }
            }
            PurchaseButton(title: button, height: 38, action: action).disabled(model.waiting)
        }
        .padding(12)
        .background(PurchaseStyle.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    // MARK: After checkout opened

    private func result(_ c: Checkout) -> some View {
        let name = plans.first { $0.id == c.plan }?.name ?? c.plan
        let title = switch c.result {
        case .waiting: String(ui: "Waiting for your \(name) payment. The plan switches on by itself once it is paid.")
        case .paid: String(ui: "Payment received: \(name) is active.")
        case .expired: String(ui: "This order passed its payment deadline. Choose a plan again.")
        }
        return PurchaseResult(kind: c.result, title: title)
    }

    /// The service stopped watching: the order was paid, or it expired. An order still pending keeps the page waiting.
    private func settle() {
        guard let c = checkout, c.result == .waiting, model.status.pendingOrder == nil else { return }
        let paid = model.status.paidOrder.map { $0.orderNo != c.paidBefore } ?? false
        checkout?.result = paid ? .paid : .expired
    }

    // MARK: Service calls

    private func load() async {
        if picked == nil { picked = initialPickPlan }
        do {
            let r = try await model.client.plans()
            livePlans = r.live ?? false
            cnyMethods = r.cnyMethods ?? []
            plans = r.plans
            ready = true
        } catch {
            turn(to: .unavailable) { failure = words(for: error, else: String(ui: "The plans did not load. Close this page and open it again.")) }
        }
    }

    private func buy(_ p: AccountPlan) {
        guard ready, model.loaded, !opening else { return }
        guard model.status.signedIn else { Task { await model.signIn() }; return }
        opening = true
        failure = nil
        let paidBefore = model.status.paidOrder?.orderNo
        // The service takes a method only where there is a choice: yuan with WeChat Pay on offer.
        let way = methods.count > 1 ? chosen.rawValue : nil
        PurchaseFunnel.planPicked(model.client, plan: p.id, method: chosen, currency: PlanCurrency.code)
        Task {
            do {
                let url = try await model.client.checkoutURL(plan: p.id, currency: PlanCurrency.code, method: way)
                NSWorkspace.shared.open(url)
                model.error = nil
                turn(to: .result) { opening = false; checkout = Checkout(plan: p.id, url: url, paidBefore: paidBefore) }
                Task { await model.watchPayment(); settle() }
            } catch {
                opening = false
                failure = words(for: error, else: String(ui: "The payment page did not open. Please try again."))
            }
        }
    }

    /// The reason in the interface's language: the service's own message is English and names internals.
    private func words(for error: Error, else fallback: String) -> String {
        (error as? AccountError)?.code == "unreachable" ? String(ui: "Could not reach OpenSkydive. Check your network and try again.") : fallback
    }
}
