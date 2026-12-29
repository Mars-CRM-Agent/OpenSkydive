// The purchase funnel of the usage log (docs/usage-log.md "Purchase funnel"): the credits strip shown and its Top up,
// the plans sheet opened (from Settings, the strip, the strip once credits ran out, or a link) and the plan picked.
// The service records checkout_open itself when it opens checkout. Fire and forget: nothing waits on an event and a
// failure (an older service, the service restarting) never touches the purchase. Only values from closed lists.
import Foundation

enum PurchaseFunnel {
    /// Where the plans sheet was opened from.
    enum Entry: String { case settings, strip, exhausted, link }

    static func send(_ client: AccountClient?, _ name: String, _ props: [String: Any] = [:]) {
        guard let client else { return }
        Task { try? await client.funnel(name, props) }
    }

    static func plansOpened(_ client: AccountClient?, from entry: Entry) {
        send(client, "plans_sheet_open", ["entry": entry.rawValue])
    }

    /// The strip's entry: `exhausted` once the plan's credits are used up.
    static func stripEntry(_ share: Double?) -> Entry { (share ?? 1) <= 0 ? .exhausted : .strip }

    static func planPicked(_ client: AccountClient?, plan: String, method: PurchaseMethod, currency: String) {
        send(client, "plan_pick", ["plan": plan, "method": method.rawValue, "currency": currency])
    }

    /// The strip's props: its band (CreditsWatch.band) and the running plan.
    static func strip(_ share: Double, plan: String?) -> [String: Any] {
        var props: [String: Any] = ["band": CreditsWatch.band(share)]
        if let plan { props["plan"] = plan }
        return props
    }
}
