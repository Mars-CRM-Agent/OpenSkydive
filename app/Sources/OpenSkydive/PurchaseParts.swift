// The purchase page's parts (AccountPlansSheet): the chosen plan's card over the website's flame (PurchaseGlow) and the
// payment ways as one radio list.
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

/// How the plan is paid. `card` is Stripe Checkout in US dollars, which offers cards and the account's other ways.
enum PurchaseMethod: String {
    case card, alipay, wechat_pay

    var name: String {
        switch self {
        case .card: String(ui: "Card")
        case .alipay: String(ui: "Alipay")
        case .wechat_pay: String(ui: "WeChat Pay")
        }
    }
    var detail: String {
        switch self {
        case .card: String(ui: "Card and more, on Stripe")
        case .alipay: String(ui: "Pay securely with Alipay")
        case .wechat_pay: String(ui: "Pay securely with WeChat Pay")
        }
    }
    /// The logos of Mars CRM's order confirmation page.
    @MainActor var icon: NSImage? { PurchaseIcon.named(self == .wechat_pay ? "wechat" : rawValue) }
}

/// The page's vector files (Resources/Payment), each read once.
@MainActor enum PurchaseIcon {
    private static var read: [String: NSImage] = [:]
    static func named(_ file: String) -> NSImage? {
        if let known = read[file] { return known }
        let image = Bundle.main.url(forResource: file, withExtension: "svg", subdirectory: "Payment").flatMap(NSImage.init(contentsOf:))
        read[file] = image
        return image
    }
}

/// The chosen plan: name, what it is for, the price and what it adds. The glow is the website's and Mars CRM's.
struct PurchasePlanCard: View {
    let plan: AccountPlan
    let trialCredits: Double?
    let smallest: Bool
    /// Which side the new plan comes from: 1 from the right, -1 from the left.
    let direction: CGFloat
    @Environment(\.colorScheme) private var scheme
    @Environment(\.redactionReasons) private var redacted

    private var purpose: String? {
        switch plan.id {
        case "starter": String(ui: "Try hosted models on small tasks")
        case "pro": String(ui: "Everyday use across apps")
        case "max": String(ui: "Heavy, all-day automation")
        default: plan.features?.last
        }
    }

    var body: some View {
        let style = PurchaseStyle(scheme), shape = RoundedRectangle(cornerRadius: 22, style: .continuous)
        details(style).purchaseRefresh(plan.id + (redacted.isEmpty ? "" : " loading"), from: CGSize(width: direction * 16, height: 0))
        .padding(20).padding(.bottom, 34) // the glow rises under the last row
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .fixedSize(horizontal: false, vertical: true)
        .background(alignment: .bottom) { PurchaseGlow().opacity(style.dark ? 1 : 0.8) }
        .background(style.panel)
        .clipShape(shape)
        .overlay(shape.strokeBorder(PurchaseStyle.orange.opacity(0.6)))
        .shadow(color: PurchaseStyle.orange.opacity(style.dark ? 0.28 : 0.2), radius: 22, y: 10)
    }

    private func details(_ style: PurchaseStyle) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: plan.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(style.accent)
            if let purpose { Text(verbatim: purpose).font(.system(size: 19, weight: .semibold)).foregroundStyle(style.text).padding(.top, 6) }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: PlanCurrency.price(plan)).font(.system(size: 38, weight: .semibold)).tracking(-1).monospacedDigit().foregroundStyle(style.text)
                Text("/ 30 days").font(.system(size: 13)).foregroundStyle(style.muted)
            }
            .padding(.top, 12)
            VStack(alignment: .leading, spacing: 7) {
                if let credits = plan.credits, credits > 0 {
                    row("plan-credits", String(ui: "\(creditCount(credits)) credits"), style)
                    if let trialCredits {
                        // The smallest plan adds less than the trial already gave: say so plainly.
                        Text(verbatim: smallest ? String(ui: "Adds only \(creditCount(credits)) credits to the \(creditCount(trialCredits)) you have.")
                                                : String(ui: "Adds \(creditCount(credits)) credits to the \(creditCount(trialCredits)) you have."))
                            .font(.system(size: 12)).foregroundStyle(smallest ? style.accent : style.muted).padding(.leading, 26)
                    }
                }
                row("plan-model", String(ui: "Hosted vision model, no key needed"), style)
                row("plan-memory", String(ui: "Log upload and long-term memory"), style)
            }
            .padding(.top, 14)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The icons of the website's plan cards (site/pricing.css `data-i`).
    private func row(_ icon: String, _ text: String, _ style: PurchaseStyle) -> some View {
        HStack(spacing: 8) {
            if let image = PurchaseIcon.named(icon) { Image(nsImage: image).renderingMode(.template).resizable().frame(width: 18, height: 18).foregroundStyle(style.accent) }
            Text(verbatim: text).font(.system(size: 13)).foregroundStyle(style.text)
        }
    }
}

/// The payment ways. One frame marks the chosen way and travels between the rows.
struct PurchaseMethods: View {
    let methods: [PurchaseMethod]
    let selected: PurchaseMethod
    let row: CGFloat
    let onSelect: (PurchaseMethod) -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private static let gap: CGFloat = 8

    var body: some View {
        let style = PurchaseStyle(scheme), shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        let index = CGFloat(methods.firstIndex(of: selected) ?? 0)
        VStack(spacing: Self.gap) {
            ForEach(methods, id: \.self) { method in
                Button { onSelect(method) } label: { line(method, style) }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(method == selected ? .isSelected : [])
                    .accessibilityIdentifier("pay-\(method.rawValue)")
            }
        }
        .overlay(alignment: .top) {
            shape.fill(PurchaseStyle.orange.opacity(0.08)).overlay(shape.strokeBorder(PurchaseStyle.orange, lineWidth: 1.5))
                .frame(height: row).offset(y: index * (row + Self.gap)).allowsHitTesting(false)
        }
        .animation(reduceMotion ? nil : PurchaseMotion.move(), value: selected)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text("Payment method"))
    }

    private func line(_ method: PurchaseMethod, _ style: PurchaseStyle) -> some View {
        HStack(spacing: 12) {
            if let icon = method.icon { Image(nsImage: icon).resizable().frame(width: 30, height: 30).background(.white, in: RoundedRectangle(cornerRadius: 8)) }
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: method.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(style.text)
                Text(verbatim: method.detail).font(.system(size: 11)).foregroundStyle(style.muted)
            }
            Spacer(minLength: 8)
            Circle().strokeBorder(method == selected ? PurchaseStyle.orange : style.muted.opacity(0.75), lineWidth: 1.5).frame(width: 18, height: 18)
                .overlay(Circle().fill(PurchaseStyle.orange).frame(width: 9, height: 9).scaleEffect(method == selected ? 1 : 0))
        }
        .padding(.horizontal, 14).frame(height: row)
        .background(style.chip, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(Rectangle())
    }
}

/// A line the user reads before paying. Its room opens first and the words fade in after; on the way out the words go
/// first. Its height is 0 without a text, so the parts under it slide.
struct PurchaseNotice: View {
    let text: String?
    let tint: Color
    /// While the page opens the line is in place from the start.
    var opening = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown: String?
    @State private var lit = false

    var body: some View {
        VStack(spacing: 0) {
            if let shown {
                Text(verbatim: shown).font(.system(size: 13)).foregroundStyle(tint).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.top, 12).opacity(lit ? 1 : 0).transition(.identity)
            }
        }
        .frame(maxWidth: .infinity)
        .onChange(of: text, initial: true) { old, new in follow(new, first: old == new) }
    }

    private func follow(_ new: String?, first: Bool) {
        if first || opening || reduceMotion { shown = new; lit = new != nil; return }
        if let new {
            withAnimation(shown == nil ? PurchaseMotion.enter : nil) { shown = new }
            withAnimation(PurchaseMotion.enter.delay(PurchaseMotion.leaveSeconds)) { lit = true }
        } else {
            withAnimation(PurchaseMotion.leave) { lit = false }
            DispatchQueue.main.asyncAfter(deadline: .now() + PurchaseMotion.leaveSeconds) {
                if text == nil { withAnimation(PurchaseMotion.enter) { shown = nil } }
            }
        }
    }
}
