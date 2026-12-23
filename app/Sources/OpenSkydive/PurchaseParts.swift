// The purchase page's parts (AccountPlansSheet): the chosen plan's card with the warm glyph glow, the payment ways as
// one radio list, and the waiting / paid / expired view after checkout opened in the browser.
import SwiftUI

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
    @MainActor var icon: NSImage? { Self.icons[self] }
    @MainActor private static let icons: [PurchaseMethod: NSImage] = {
        var found: [PurchaseMethod: NSImage] = [:]
        for (method, file) in [(PurchaseMethod.card, "card"), (.alipay, "alipay"), (.wechat_pay, "wechat")] {
            found[method] = Bundle.main.url(forResource: file, withExtension: "svg", subdirectory: "Payment").flatMap(NSImage.init(contentsOf:))
        }
        return found
    }()
}

/// The chosen plan: name, what it is for, the price and what it adds. The glow is the website's and Mars CRM's.
struct PurchasePlanCard: View {
    let plan: AccountPlan
    let trialCredits: Double?
    let smallest: Bool
    /// Which side the new plan comes from: 1 from the right, -1 from the left.
    let direction: CGFloat
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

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
        ZStack(alignment: .topLeading) {
            details(style).id(plan.id)
                .transition(reduceMotion ? .identity : .asymmetric(insertion: .offset(x: direction * 24).combined(with: .opacity), removal: .opacity))
        }
        .padding(20).padding(.bottom, 34) // the glow rises under the last row
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .fixedSize(horizontal: false, vertical: true)
        .background(alignment: .bottom) { glow.id(plan.id).transition(reduceMotion ? .identity : .opacity) }
        .background(style.panel)
        .clipShape(shape)
        .overlay(shape.strokeBorder(PurchaseStyle.orange.opacity(0.6)))
        .shadow(color: PurchaseStyle.orange.opacity(style.dark ? 0.28 : 0.2), radius: 22, y: 10)
    }

    /// The website's orange to amber.
    private static let glowColours = [0xf97316, 0xf97316, 0xeab308, 0xeab308].map(ASCIIGlow.oklab)

    @ViewBuilder private var glow: some View {
        if let library = ASCIIGlow.library {
            ASCIIGlow(library: library, centreX: 0, cell: 14, colours: Self.glowColours)
                .frame(height: 96)
                .mask(LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom))
                .opacity(scheme == .dark ? 0.9 : 0.55)
                .allowsHitTesting(false).accessibilityHidden(true)
        }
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
                    row("creditcard.fill", String(ui: "\(creditCount(credits)) credits"), style)
                    if let trialCredits {
                        // The smallest plan adds less than the trial already gave: say so plainly.
                        Text(verbatim: smallest ? String(ui: "Adds only \(creditCount(credits)) credits to the \(creditCount(trialCredits)) you have.")
                                                : String(ui: "Adds \(creditCount(credits)) credits to the \(creditCount(trialCredits)) you have."))
                            .font(.system(size: 12)).foregroundStyle(smallest ? style.accent : style.muted).padding(.leading, 26)
                    }
                }
                row("eye.fill", String(ui: "Hosted vision model, no key needed"), style)
                row("brain", String(ui: "Log upload and long-term memory"), style)
            }
            .padding(.top, 14)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ symbol: String, _ text: String, _ style: PurchaseStyle) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(style.accent).frame(width: 18)
            Text(verbatim: text).font(.system(size: 13)).foregroundStyle(style.text)
        }
    }
}

/// The payment ways. One frame marks the chosen way and travels between the rows.
struct PurchaseMethods: View {
    let methods: [PurchaseMethod]
    let selected: PurchaseMethod
    let onSelect: (PurchaseMethod) -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private static let height: CGFloat = 56, gap: CGFloat = 8

    var body: some View {
        let style = PurchaseStyle(scheme), shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        let index = CGFloat(methods.firstIndex(of: selected) ?? 0)
        VStack(spacing: Self.gap) {
            ForEach(methods, id: \.self) { method in
                Button { onSelect(method) } label: { row(method, style) }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(method == selected ? .isSelected : [])
                    .accessibilityIdentifier("pay-\(method.rawValue)")
            }
        }
        .overlay(alignment: .top) {
            shape.fill(PurchaseStyle.orange.opacity(0.08)).overlay(shape.strokeBorder(PurchaseStyle.orange, lineWidth: 1.5))
                .frame(height: Self.height).offset(y: index * (Self.height + Self.gap)).allowsHitTesting(false)
        }
        .animation(reduceMotion ? nil : PurchaseMotion.move(), value: selected)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text("Payment method"))
    }

    private func row(_ method: PurchaseMethod, _ style: PurchaseStyle) -> some View {
        HStack(spacing: 12) {
            if let icon = method.icon { Image(nsImage: icon).resizable().frame(width: 30, height: 30).background(.white, in: RoundedRectangle(cornerRadius: 8)) }
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: method.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(style.text)
                Text(verbatim: method.detail).font(.system(size: 11)).foregroundStyle(style.muted)
            }
            Spacer(minLength: 8)
            Circle().strokeBorder(method == selected ? PurchaseStyle.orange : style.muted.opacity(0.5), lineWidth: 1.5).frame(width: 18, height: 18)
                .overlay(Circle().fill(PurchaseStyle.orange).frame(width: 9, height: 9).scaleEffect(method == selected ? 1 : 0))
        }
        .padding(.horizontal, 14).frame(height: Self.height)
        .background(style.chip, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(Rectangle())
    }
}

/// After checkout opened in the browser: a turning ring while the service watches the order, a check that draws itself
/// once it is paid, a cross once the order expired.
struct PurchaseResult: View {
    enum Kind { case waiting, paid, expired }
    let kind: Kind
    let title: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn = false
    @State private var turning = false

    var body: some View {
        let style = PurchaseStyle(scheme), colour = kind == .paid ? style.done : kind == .expired ? style.danger : PurchaseStyle.orange
        let stroke = StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round), whole = drawn || reduceMotion
        VStack(spacing: 18) {
            ZStack {
                Circle().trim(from: 0, to: kind == .waiting ? 0.28 : whole ? 1 : 0).stroke(colour, style: stroke)
                    .rotationEffect(.degrees(kind == .waiting && turning ? 360 : 0))
                    .animation(reduceMotion ? nil : kind == .waiting ? .linear(duration: 1).repeatForever(autoreverses: false) : PurchaseMotion.move(0.56), value: turning)
                PurchaseMark(cross: kind == .expired).trim(from: 0, to: kind != .waiting && whole ? 1 : 0).stroke(colour, style: stroke)
                    .animation(reduceMotion ? nil : PurchaseMotion.move(0.36).delay(0.36), value: drawn)
            }
            .frame(width: 64, height: 64)
            Text(verbatim: title).font(.system(size: 17, weight: .semibold)).foregroundStyle(style.text)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 40)
        .onAppear { withAnimation(reduceMotion ? nil : PurchaseMotion.move(0.56)) { drawn = true }; turning = !reduceMotion }
        .accessibilityElement(children: .combine)
    }
}

private struct PurchaseMark: Shape {
    let cross: Bool
    func path(in r: CGRect) -> Path {
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + r.width * x / 64, y: r.minY + r.height * y / 64) }
        return Path { p in
            if cross { p.move(to: at(23, 23)); p.addLine(to: at(41, 41)); p.move(to: at(41, 23)); p.addLine(to: at(23, 41)) }
            else { p.move(to: at(20, 33.5)); p.addLine(to: at(28.5, 42)); p.addLine(to: at(45, 24.5)) }
        }
    }
}
