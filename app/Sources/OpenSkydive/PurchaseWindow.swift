// The purchase page's window follows the page: its top edge stays and its bottom edge moves with the content's curve.
// Left to SwiftUI, the window takes the new height at once while the content still moves, which shows as a jump.
import SwiftUI

extension View {
    /// Pins the page to the top of its window and gives the window the page's height. Its own window shows once the page
    /// is `ready`, at that height, and after 0.4 s at the latest.
    func purchaseWindow(opening: CGFloat, ready: Bool) -> some View { modifier(PurchaseWindow(opening: opening, ready: ready)) }
}

private struct PurchaseWindow: ViewModifier {
    /// The height a sheet is made with, before the page is measured.
    let opening: CGFloat
    let ready: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var height: CGFloat = 0
    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .frame(minHeight: 0, idealHeight: opening, maxHeight: .infinity, alignment: .top)
            .background(PurchaseWindowFit(height: height, ready: ready, animated: !reduceMotion))
    }
}

private struct PurchaseWindowFit: NSViewRepresentable {
    let height: CGFloat
    let ready: Bool
    let animated: Bool
    func makeNSView(context: Context) -> FitView { FitView() }
    func updateNSView(_ view: FitView, context: Context) { view.fit(height, animated: animated); if ready { view.ready() } }

    final class FitView: NSView {
        private var height: CGFloat = 0
        private var placed = false
        private var veiled = false
        private var settling = false

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            placed = false
            guard let window else { return }
            // The window was made transparent: SwiftUI attaches this view only after the window is on screen.
            if window.alphaValue == 0 {
                veiled = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in self?.show() }
            }
            DispatchQueue.main.async { [weak self] in self?.apply(animated: false) }
        }

        /// The page has its real content: two frames later its height is final and the window can show.
        func ready() {
            guard veiled, !settling else { return }
            settling = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { [weak self] in self?.show() }
        }

        private func show() {
            guard veiled, let window else { return }
            veiled = false
            NSAnimationContext.runAnimationGroup { context in
                context.duration = PurchaseMotion.leaveSeconds
                window.animator().alphaValue = 1
            }
        }

        func fit(_ height: CGFloat, animated: Bool) {
            guard height > 0, abs(height - self.height) > 0.5 else { return }
            self.height = height
            // Not inside SwiftUI's own update: a new window size asks it for a layout.
            DispatchQueue.main.async { [weak self] in self?.apply(animated: animated) }
        }

        private func apply(animated: Bool) {
            guard let window, height > 0 else { return }
            var frame = window.frame
            let titleBar = max(0, frame.height - window.contentLayoutRect.height), target = height + titleBar
            guard abs(frame.height - target) > 0.5 else { placed = true; return }
            frame.origin.y = frame.maxY - target
            frame.size.height = target
            // A page that grows past the foot of the screen moves up instead.
            if window.sheetParent == nil, let screen = window.screen { frame.origin.y = max(frame.origin.y, screen.visibleFrame.minY) }
            guard animated, placed, !veiled, window.isVisible else { placed = true; window.setFrame(frame, display: true); return }
            NSAnimationContext.runAnimationGroup { context in
                context.duration = PurchaseMotion.enterSeconds
                context.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
                window.animator().setFrame(frame, display: true)
            }
        }
    }
}
