// What became of the order (AccountPlansSheet): a turning ring while the service watches it, a check that draws itself
// once it is paid, a cross once it expired. One view for all three, so the change happens in place.
import SwiftUI

struct PurchaseResult: View {
    enum Kind { case waiting, paid, expired }
    let kind: Kind
    let title: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let style = PurchaseStyle(scheme), colour = kind == .expired ? style.danger : style.done, done = kind != .waiting
        let stroke = StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round)
        VStack(spacing: 18) {
            ZStack {
                PurchaseTurn(stroke: stroke).opacity(done ? 0 : 1)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.2).delay(0.12), value: kind)
                Circle().trim(from: 0, to: done ? 1 : 0).stroke(colour, style: stroke).rotationEffect(.degrees(-90))
                    .animation(reduceMotion ? nil : PurchaseMotion.move(0.56), value: kind)
                PurchaseMark(cross: kind == .expired).trim(from: 0, to: done ? 1 : 0).stroke(colour, style: stroke)
                    .animation(reduceMotion ? nil : PurchaseMotion.move(0.36).delay(0.3), value: kind)
            }
            .frame(width: 64, height: 64)
            Text(verbatim: title).font(.system(size: 17, weight: .semibold)).foregroundStyle(style.text)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                .frame(minHeight: 44, alignment: .top) // two lines, so the ring stays while the words change
                .purchaseRefresh(title)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// The arc of a wait. Still under Reduce Motion.
private struct PurchaseTurn: View {
    let stroke: StrokeStyle
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date()
    var body: some View {
        TimelineView(.animation(paused: reduceMotion)) { time in
            Circle().trim(from: 0, to: 0.28).stroke(PurchaseStyle.orange, style: stroke)
                .rotationEffect(.degrees(reduceMotion ? 0 : (time.date.timeIntervalSince(start) * 360).truncatingRemainder(dividingBy: 360)))
        }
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
