// The credits left on the account's plan, for the strip under the command bar (CreditsStrip). Below half of the
// plan's credits the strip offers a top-up (the same plan bought again adds its credits to what is left, docs/account.md
// "Plans") and the plans sheet. The service re-reads the account from the server only when asked, so this asks:
// when the bar opens (at most once a minute) and every 5 minutes. Signed out, the install's free credits show from the
// start with Sign in (which brings the 2,000-credit trial); with no plan, nothing shows.
// Once the user has seen the strip (the bar closed while it showed), it rests for a day, except when credits run out.
import AppKit
import Foundation

@MainActor
final class CreditsWatch: ObservableObject {
    static let shared = CreditsWatch()
    /// The strip shows below this share of the plan's credits.
    static let threshold = 0.5
    /// The strip and the gap above it: Pill.height and Pill.gap (kept literal: nonisolated).
    nonisolated static let rowHeight: CGFloat = 48
    private static let dismissedKey = "creditsStripDismissed"
    private static let seenKey = "creditsStripSeenAt"
    /// After the user has seen the strip once, it stays away this long (founder 2026-12-19: do not nag).
    nonisolated static let rest: TimeInterval = 24 * 3600

    /// The share of the plan's credits left (0...1) while it is under the threshold and not dismissed; nil hides the strip.
    @Published private(set) var left: Double?
    @Published private(set) var status = AccountStatus()
    @Published private(set) var busy = false
    /// Opens the plans window (AppDelegate).
    var openPlans: () -> Void = {}
    /// Opens Settings > Account (HUDController), for Sign in on the free-credits strip.
    var openAccount: () -> Void = {}
    /// The strip counts the install's free credits (signed out), not a plan's.
    var free: Bool { !status.signedIn }
    private var client: AccountClient?
    private var plans: [AccountPlan] = []
    private var livePlans = false
    private var cnyMethods: [String] = []
    private var lastRefresh = Date.distantPast
    private var timer: Timer?
    private var previewing = false
    private var barOpen = false
    private var shownThisOpening = false

    func start(base: URL) {
        client = AccountClient(base: base)
        poke(force: true)
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { _ in
            Task { @MainActor in CreditsWatch.shared.poke(force: true) }
        }
    }

    /// The bar opened: re-read the account from the server unless that happened in the last minute.
    /// A read that fails (the service still starting) leaves no refresh time and tries again in 3 s, up to `retries` times,
    /// so the strip (free credits on a fresh install) shows once the service answers.
    func poke(force: Bool = false, retries: Int = 20) {
        guard let client, force || Date().timeIntervalSince(lastRefresh) > 60 else { return }
        lastRefresh = Date()
        Task {
            guard let s = try? await client.status() else {
                lastRefresh = .distantPast
                guard retries > 0 else { return }
                try? await Task.sleep(for: .seconds(3))
                poke(force: true, retries: retries - 1)
                return
            }
            update(s)
            // Signed out too: the refresh gets or re-reads the install's free credits.
            guard let fresh = try? await client.refresh() else { return }
            update(fresh)
        }
    }

    func update(_ s: AccountStatus) {
        status = s
        let share = Self.share(s)
        let threshold = s.signedIn ? Self.threshold : 1.01 // free credits show from the first one spent
        left = share.flatMap { $0 < threshold && !dismissed(s, $0) && !resting($0) ? $0 : nil }
        reportShown()
    }

    /// The strip was seen less than `rest` ago; "used up" always shows, since hosted models then stop.
    private func resting(_ share: Double) -> Bool {
        guard share > 0, let seen = UserDefaults.standard.object(forKey: Self.seenKey) as? Date else { return false }
        return Date().timeIntervalSince(seen) < Self.rest
    }

    /// The bar closed (or the cross was clicked, dismiss): a strip that showed counts as seen and rests for a day (HUDController.hide).
    func barClosed() {
        barOpen = false
        shownThisOpening = false
        guard left != nil, !previewing else { return }
        UserDefaults.standard.set(Date(), forKey: Self.seenKey)
        left = nil
    }

    /// The share of the running plan's credits left, signed out of the free credits; nil without either.
    nonisolated static func share(_ s: AccountStatus) -> Double? {
        let credits = s.signedIn ? (s.plan != nil ? s.credits : nil) : s.freeCredits
        guard let c = credits, let limit = c.limit, limit > 0 else { return nil }
        return min(1, max(0, (limit - (c.used ?? 0)) / limit))
    }

    /// Steps the strip comes back at after a dismiss: under half, a fifth, a twentieth, and used up.
    nonisolated static func band(_ share: Double) -> Int {
        share <= 0 ? 0 : share < 0.05 ? 5 : share < 0.2 ? 20 : 50
    }

    /// One key per plan period and band: a purchase (a new end date) or a lower band shows the strip again.
    private func key(_ s: AccountStatus, _ share: Double) -> String { "\(s.planEndsAt ?? "-")|\(Self.band(share))" }
    private func dismissed(_ s: AccountStatus, _ share: Double) -> Bool {
        UserDefaults.standard.string(forKey: Self.dismissedKey) == key(s, share)
    }

    func dismiss() {
        guard let share = Self.share(status) else { return }
        UserDefaults.standard.set(key(status, share), forKey: Self.dismissedKey)
        if !previewing { UserDefaults.standard.set(Date(), forKey: Self.seenKey) }
        left = nil
    }

    /// The plan "Top up" buys: the running paid plan again, or Starter (the smallest) during the free trial.
    var topUpPlanId: String { ["starter", "pro", "max"].contains(status.plan ?? "") ? status.plan! : "starter" }
    var topUpPlan: AccountPlan? { plans.first { $0.id == topUpPlanId } }

    func loadPlans() async {
        guard plans.isEmpty, let client else { return }
        if let r = try? await client.plans() {
            plans = r.plans
            livePlans = r.live ?? false
            cnyMethods = r.cnyMethods ?? []
        }
        objectWillChange.send()
    }

    /// The plans sheet from the strip (its "Plans", or a Top up that needs a choice), recorded for the purchase funnel.
    func showPlans() {
        PurchaseFunnel.plansOpened(client, from: PurchaseFunnel.stripEntry(Self.share(status)))
        openPlans()
    }

    /// The bar opened (HUDController.show): the strip, now or once the refresh brings it, counts as shown.
    func barOpened() {
        barOpen = true
        reportShown()
    }

    /// One credits_strip_shown per bar opening that showed the strip, for a plan's credits only.
    private func reportShown() {
        guard barOpen, !shownThisOpening, !previewing, !free, left != nil else { return }
        shownThisOpening = true
        PurchaseFunnel.send(client, "credits_strip_shown", stripProps)
    }

    private var stripProps: [String: Any] { PurchaseFunnel.strip(Self.share(status) ?? 0, plan: status.plan) }

    /// Checkout for the top-up plan in the browser; opens the plans sheet when CNY offers a WeChat/Alipay choice.
    func topUp() {
        guard let client, !busy else { return }
        PurchaseFunnel.send(client, "credits_strip_topup_click", stripProps)
        if PlanCurrency.code == "CNY" && livePlans && cnyMethods.contains("wechat_pay") { showPlans(); return }
        busy = true
        Task {
            defer { busy = false }
            do { NSWorkspace.shared.open(try await client.checkoutURL(plan: topUpPlanId, currency: PlanCurrency.code)) } catch { showPlans() }
        }
    }

    /// A preview for captures (`--show credits`): 45% of a Pro plan left.
    func preview(share: Double = 0.45) {
        var s = AccountStatus()
        s.signedIn = true
        s.plan = "pro"
        s.credits = AccountStatus.Credits(used: 2690 * (1 - share), limit: 2690)
        status = s
        left = share
        previewing = true
    }
}
