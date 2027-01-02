// The running badge's mark: the companion glyph with its ring turning while the run goes on and its pointer giving a
// small shake, at each step and now and then. The coloured cursors leave from this pointer (CursorCompanion), in its
// shape (MarkPointer). Core Animation runs the motion in the window server, so a long run costs the app no frames.
import AppKit
import SwiftUI

/// The mark's pointer, in the 256-unit companion artwork (design/glyph/companion-256.png), y down.
struct MarkPointer: Shape {
    /// Points per artwork unit for a mark of BadgeMarkView.side.
    static let unit = BadgeMarkView.side / 256
    /// The pointer's tip and its area centroid, from the mark's top-left corner.
    static let tip = 101 * unit
    static let centre = 124.7348 * unit

    static let outline: CGPath = {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 150, y: 110))
        p.addLine(to: CGPoint(x: 114, y: 98))
        p.addCurve(to: CGPoint(x: 98, y: 114), control1: CGPoint(x: 104, y: 95), control2: CGPoint(x: 95, y: 104))
        p.addLine(to: CGPoint(x: 110, y: 150))
        p.addCurve(to: CGPoint(x: 133, y: 149), control1: CGPoint(x: 114, y: 162), control2: CGPoint(x: 130, y: 161))
        p.addCurve(to: CGPoint(x: 149, y: 133), control1: CGPoint(x: 136, y: 137), control2: CGPoint(x: 137, y: 136))
        p.addCurve(to: CGPoint(x: 150, y: 110), control1: CGPoint(x: 161, y: 130), control2: CGPoint(x: 162, y: 114))
        p.closeSubpath()
        return p
    }()

    /// Where the pointer lies in a mark of BadgeMarkView.side.
    static let bounds = outline.boundingBoxOfPath.applying(CGAffineTransform(scaleX: unit, y: unit))

    /// The pointer alone, filling `rect` (`bounds` at some scale), so a gradient runs across it.
    func path(in rect: CGRect) -> Path {
        let s = rect.width / Self.bounds.width
        return Path(Self.outline).applying(CGAffineTransform(translationX: rect.minX - Self.bounds.minX * s, y: rect.minY - Self.bounds.minY * s)
            .scaledBy(x: s * Self.unit, y: s * Self.unit))
    }
}

@MainActor
final class BadgeMarkView: NSView {
    nonisolated static let side: CGFloat = 72
    private let face = CALayer(), ring = CALayer(), pointer = CAShapeLayer()
    private var running = false
    private var lastShake = 0.0

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: Self.side, height: Self.side))
        wantsLayer = true
        let bounds = CGRect(x: 0, y: 0, width: Self.side, height: Self.side), middle = CGPoint(x: bounds.midX, y: bounds.midY)
        let image = BrandMark.companionImage(diameter: 256)
        ring.contents = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
        // Covers the artwork's own still pointer at every angle of the ring.
        let cover = CALayer()
        cover.bounds = CGRect(x: 0, y: 0, width: 28, height: 28)
        cover.cornerRadius = 14
        cover.backgroundColor = BrandMark.rgb(0x141516)
        // Layers count y up, the artwork counts it down.
        var flip = CGAffineTransform(translationX: 0, y: Self.side).scaledBy(x: MarkPointer.unit, y: -MarkPointer.unit)
        pointer.path = MarkPointer.outline.copy(using: &flip)
        pointer.fillColor = .white
        pointer.contentsScale = 4 // stays sharp at the bar's largest size
        for layer in [face, ring, pointer] { layer.bounds = bounds }
        for layer in [face, ring, cover] { layer.position = middle }
        let centroid = CGPoint(x: MarkPointer.centre, y: Self.side - MarkPointer.centre)
        pointer.anchorPoint = CGPoint(x: centroid.x / Self.side, y: centroid.y / Self.side)
        pointer.position = centroid
        for layer in [ring, cover, pointer] { face.addSublayer(layer) }
        layer?.addSublayer(face)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Clicks belong to the button around the mark.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override var intrinsicContentSize: NSSize { NSSize(width: Self.side, height: Self.side) }

    /// The badge came up for a run: the mark pops in and the ring starts to turn.
    func start() {
        guard !running else { return }
        running = true
        guard !PanelTicker.reduceMotion else { return }
        face.add(Self.keys("transform.scale", [0.78, 1.035, 1], at: [0, 0.6, 1], duration: 0.29), forKey: "entry")
        turn()
        shake()
    }

    func stop() {
        running = false
        for layer in [face, ring, pointer] { layer.removeAllAnimations() }
    }

    /// The run acted somewhere new: the pointer shakes, unless it is shaking already.
    func pulse() {
        guard running, !PanelTicker.reduceMotion else { return }
        if (CACurrentMediaTime() - lastShake).truncatingRemainder(dividingBy: Self.shakeEvery) >= 0.35 { shake() }
    }

    /// A view that leaves its window loses its animations.
    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        guard running, window != nil, !PanelTicker.reduceMotion else { return }
        turn()
        shake()
    }

    private static let shakeEvery = 1.8

    private func turn() {
        let spin = CABasicAnimation(keyPath: "transform.rotation.z")
        spin.fromValue = 0
        spin.toValue = -2 * Double.pi // clockwise
        spin.duration = 3.6
        spin.repeatCount = .infinity
        ring.add(spin, forKey: "turn")
    }

    private func shake() {
        lastShake = CACurrentMediaTime()
        let degrees = [0, 5, -3, 1.2, 0, 0]
        let shake = Self.keys("transform.rotation.z", degrees.map { $0 * .pi / 180 }, at: [0, 0.042, 0.087, 0.13, 0.18, 1], duration: Self.shakeEvery)
        shake.repeatCount = .infinity
        pointer.add(shake, forKey: "shake")
    }

    private static func keys(_ path: String, _ values: [Double], at times: [Double], duration: Double) -> CAKeyframeAnimation {
        let a = CAKeyframeAnimation(keyPath: path)
        a.values = values
        a.keyTimes = times.map { NSNumber(value: $0) }
        a.timingFunctions = Array(repeating: CAMediaTimingFunction(name: .default), count: values.count - 1)
        a.duration = duration
        return a
    }
}

/// Shows the badge's one mark view, which RunBadge starts and stops.
struct BadgeMark: NSViewRepresentable {
    let view: BadgeMarkView
    func makeNSView(context: Context) -> BadgeMarkView { view }
    func updateNSView(_ nsView: BadgeMarkView, context: Context) {}
}
