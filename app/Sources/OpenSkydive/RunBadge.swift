// While the bar's run goes on, the bar is put away (in voice mode too) and all that stays at the top of the
// screen is our mark and a talk capsule under it: what the run is thinking or doing, what the user is saying
// while voice mode listens, and a stop control. The result then appears where the run acted (OutputFloat).
// A click on the mark brings the whole bar back, to type a correction. The bar folds into the mark when a run starts
// (PanelFlight.fold), each agent's cursor leaves from the mark's pointer (CursorCompanion), and the badge slides aside
// when a step lands under it.
import AppKit
import Combine
import SwiftUI

/// Clicks reach the buttons at once, with the panel never taking key: typing stays with the frontmost app.
private final class BadgeHost<V: View>: NSHostingView<V> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class BadgePanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class RunBadge {
    private let model: HUDModel
    private let settings: AppSettings
    /// The factor the panel was last sized for; the content draws at it (ScaledContent).
    private let contentScale: PanelScale
    private let panel: BadgePanel
    private let barVisible: () -> Bool
    private let mark = BadgeMarkView()
    private let slide = PanelTicker()
    /// The badge went away: no cursor leaves from it until it shows again.
    var onHidden: () -> Void = {}
    /// The run's last target, while the badge shows: a wider capsule may come to cover it.
    private var target: NSPoint?
    /// The badge's top edge, or where it is sliding to.
    private var top: CGFloat = 0
    private var capsuleWidth: CGFloat = 0
    private var lastPulse: CGPoint?
    private var subs = Set<AnyCancellable>()
    /// The capsule's words take dark ink over a light desktop and white over a dark one, as the task rows'; sampled
    /// only while the badge shows.
    private let tone: BackdropTone
    /// Mark and capsule, with a margin for the glass edge. The same sizes as on Windows (RunBadge.cs).
    static let size = NSSize(width: 400, height: 160)
    /// How far the mark and the capsule reach down from the top: a result card shows under it (OutputFloat).
    static let reach: CGFloat = 126
    /// The mark's top edge from the panel's.
    static let markTop: CGFloat = 8
    /// The mark's centre from the panel's top, which is the bar's: the bar folds into this point.
    static let markCentre = markTop + BadgeMarkView.side / 2

    init(model: HUDModel, settings: AppSettings, openBar: @escaping () -> Void, barVisible: @escaping () -> Bool) {
        self.model = model
        self.settings = settings
        contentScale = PanelScale(settings.hudScale)
        self.barVisible = barVisible
        panel = BadgePanel(contentRect: NSRect(origin: .zero, size: Self.size),
                           styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView], backing: .buffered, defer: false)
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        let tone = BackdropTone(watching: panel)
        self.tone = tone
        let view = ScaledContent(scale: contentScale) { [mark] in
            RunBadgeView(model: model, mark: mark, openBar: openBar, onWidth: { [weak self] in self?.capsule(width: $0) }).environmentObject(tone)
        }
        panel.contentView = BadgeHost(rootView: LocalizedRoot { view })
        // @Published sinks run before the property changes, so they pass the new value on.
        model.$phase.map { $0 == .running }.removeDuplicates().sink { [weak self] running in
            Task { @MainActor in self?.sync(running: running) }
        }.store(in: &subs)
        model.$isListening.removeDuplicates().sink { [weak self] listening in
            Task { @MainActor in self?.sync(listening: listening) }
        }.store(in: &subs)
    }

    /// Shows the badge while the bar is away and its run goes on or voice mode still listens; call it whenever
    /// the bar shows or hides.
    func sync(running: Bool? = nil, listening: Bool? = nil) {
        let runs = running ?? (model.phase == .running)
        guard runs || (listening ?? model.isListening), !barVisible() else {
            tone.run(false)
            mark.stop()
            slide.stop()
            target = nil
            panel.animationBehavior = .default
            panel.orderOut(nil)
            onHidden()
            return
        }
        // Once the run is over, a badge that stays for voice mode goes back over its result card.
        if !panel.isVisible || (!runs && target != nil) { target = nil; place() }
        // For a run it is there at once, for the bar to fold into, with the mark's own entry; otherwise it fades in and out.
        panel.animationBehavior = runs ? .none : .default
        panel.orderFrontRegardless()
        tone.run(true)
        runs ? mark.start() : mark.stop() // the ring turns only while a task runs, not while voice mode just listens
    }

    /// The bar was given another place while it is away: the mark and its capsule go there.
    func moved() {
        guard panel.isVisible else { return }
        place()
        if let target { dodge(target) }
    }

    /// Where a cursor leaves from: the tip of the mark's pointer as it is on screen now, mid-slide too, and its size.
    /// Nil while the badge is away, or under Reduce Motion: a cursor then appears where its agent works.
    func departure() -> CursorLaunch? {
        guard panel.isVisible, !PanelTicker.reduceMotion else { return nil }
        let s = contentScale.value, f = panel.frame
        return CursorLaunch(tip: NSPoint(x: f.midX - (BadgeMarkView.side / 2 - MarkPointer.tip) * s,
                                         y: f.maxY - (Self.markTop + MarkPointer.tip) * s), scale: s)
    }

    /// The bar's own run acts at `p`: a new place shakes the mark's pointer.
    func pulse(at p: CGPoint) {
        guard panel.isVisible, p != lastPulse else { return }
        lastPulse = p
        mark.pulse()
    }

    /// A step acts at `p` (AppKit coordinates): a badge over it slides above or below and stays there for the rest of
    /// the run. The bar's own saved place does not change.
    func dodge(_ p: NSPoint) {
        guard panel.isVisible else { return }
        target = p
        let s = contentScale.value, f = panel.frame
        let badge = NSRect(x: f.minX, y: top - Self.reach * s, width: f.width, height: Self.reach * s)
        let screen = NSScreen.screens.first { $0.frame.contains(NSPoint(x: badge.midX, y: badge.midY)) } ?? panel.screen
        guard let screen, let to = BadgeDodge.top(target: p, badge: badge, width: max(BadgeMarkView.side, capsuleWidth) * s,
                                                  screen: screen.visibleFrame) else { return }
        top = to
        let from = f.minY, end = to - f.height
        guard !PanelTicker.reduceMotion else { return panel.setFrameOrigin(NSPoint(x: f.minX, y: end)) }
        slide.run(on: panel, duration: 0.165, step: { [panel] t in
            let rest = CGFloat((1 - t) * (1 - t) * (1 - t))
            panel.setFrameOrigin(NSPoint(x: f.minX, y: end + (from - end) * rest))
        }, done: {})
    }

    private func capsule(width: CGFloat) {
        guard abs(width - capsuleWidth) > 0.5 else { return }
        capsuleWidth = width
        if let target { dodge(target) }
    }

    /// Top centre of where the bar opens (HUDPlacement), its top edge on the bar's.
    private func place() {
        slide.stop()
        contentScale.set(settings.hudScale)
        let s = CGFloat(settings.hudScale)
        let bar = HUDPlacement.frame(for: NSSize(width: HUDController.size.width * s, height: HUDController.size.height * s))
        let size = NSSize(width: (Self.size.width * s).rounded(), height: (Self.size.height * s).rounded())
        top = bar.maxY
        panel.setFrame(NSRect(x: bar.midX - size.width / 2, y: top - size.height, width: size.width, height: size.height), display: true)
    }
}

private extension View {
    /// The dark ink over a light desktop; over a dark one nothing is set, so the line looks exactly as before (an ink set
    /// on the text itself would override the shimmer's dimming).
    @ViewBuilder func inkOver(_ light: Bool, _ ink: Color) -> some View {
        if light { foregroundStyle(ink) } else { self }
    }
}

private struct RunBadgeView: View {
    @ObservedObject var model: HUDModel
    @EnvironmentObject private var tone: BackdropTone
    let mark: BadgeMarkView
    var openBar: () -> Void
    /// The capsule's width as laid out, in design points.
    var onWidth: (CGFloat) -> Void
    @State private var overStop = false

    var body: some View {
        VStack(spacing: 1) {
            Button(action: openBar) {
                BadgeMark(view: mark).frame(width: BadgeMarkView.side, height: BadgeMarkView.side)
                    .background(Circle().fill(Color.black.opacity(0.01)))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .help("Open the command bar")
            capsule
        }
        .padding(.top, RunBadge.markTop)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .environment(\.colorScheme, .dark)
    }

    private var capsule: some View {
        HStack(alignment: .center, spacing: 8) {
            if model.isListening {
                LevelMeter(levels: model.levels).scaleEffect(0.7).frame(width: 28, height: 20)
            }
            VStack(alignment: .leading, spacing: 2) {
                // A step reads from its start; an answer being written, or words being heard, from their end.
                Text(line).font(.system(size: 14, weight: .semibold))
                    .lineLimit(1).truncationMode(model.phase == .running && !model.streaming ? .tail : .head)
                    .inkOver(tone.light, tone.ink())
                    // Over a dark desktop the line stays exactly as before (white, dimmed to 0.45 under the band); over a
                    // light one it takes the task rows' dark ink and their dimming (TaskRow).
                    .shimmer(model.phase == .running, ink: tone.ink(), base: tone.light ? 0.7 : 0.45)
                if let heard {
                    Text(heard).font(.system(size: 12, weight: .medium)).inkOver(tone.light, tone.ink(TaskRow.dim)).foregroundStyle(.secondary)
                        .lineLimit(1).truncationMode(.head)
                }
            }
            .frame(width: textWidth, alignment: heard == nil ? .center : .leading)
            Button(action: stop) {
                ZStack {
                    Circle().fill(.white)
                    RoundedRectangle(cornerRadius: 2.5).fill(Color.black.opacity(0.85)).frame(width: 10, height: 10)
                }
                .frame(width: 28, height: 28)
                .scaleEffect(overStop ? 1.075 : 1)
                .frame(width: 34, height: 34)
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .onHover { over in withAnimation(.easeOut(duration: 0.12)) { overStop = over } }
            .help("Stop")
        }
        .padding(.leading, 14).padding(.trailing, 2).padding(.vertical, 2)
        .frame(minHeight: 38)
        .fixedSize(horizontal: false, vertical: true)
        .background(GeometryReader { geo in
            Color.clear.onAppear { onWidth(geo.size.width) }.onChange(of: geo.size.width) { _, w in onWidth(w) }
        })
        // The compositor draws the glass; this fill keeps the capsule clickable.
        .background(Capsule().fill(Color.black.opacity(0.01)))
        .darkGlass(in: Capsule())
    }

    /// The run's thinking or step while it goes on; with no run, what voice mode hears, or "Listening" between
    /// takes (Skydive's listening capsule).
    private var line: String {
        if model.phase == .running { return model.activity }
        return model.text.isEmpty ? String(ui: "Listening") : model.text
    }

    /// The capsule hugs its text: the longer line's width, between textMin and textMax; longer text is cut short.
    private var textWidth: CGFloat {
        func width(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight) -> CGFloat {
            (s as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: weight)]).width
        }
        let w = max(width(line, 14, .semibold), heard.map { width($0, 12, .medium) } ?? 0)
        return min(max(ceil(w) + 2, Self.textMin), Self.textMax)
    }

    private static let textMin: CGFloat = 72, textMax: CGFloat = 248

    /// While a run goes on and voice mode hears a correction, that take under the run's line.
    private var heard: String? {
        guard model.phase == .running, model.isListening, !model.text.isEmpty else { return nil }
        return model.text
    }

    /// Stops the run and voice mode (as a voice-key tap does); with no run, ends voice mode and sends the take in progress.
    private func stop() {
        model.phase == .running ? model.stopRunAndVoice() : model.toggleListening()
    }
}
