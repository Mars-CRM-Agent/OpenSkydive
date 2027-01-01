// Owns the command bar panel (HUDPanel) near the top of the screen: its content, place, voice key and flights.
import AppKit
import Combine
import Carbon.HIToolbox
import SwiftUI

@MainActor
final class HUDController {
    let model: HUDModel
    let companion = CursorCompanion()
    /// The other tasks acting on the Mac (MCP agents, runs of other clients), listed under the bar.
    let board = TaskBoard()
    /// Set by AppDelegate: the gear capsule in the status row opens the Settings window.
    var onOpenSettings: (() -> Void)?
    let settings: AppSettings
    let panel: HUDPanel
    let flight = PanelFlight()
    /// The factor the panel was last sized for; the content draws at it (ScaledContent).
    private let contentScale: PanelScale
    /// The run's result, floating where the run acted rather than under the bar.
    var output: OutputFloat!
    /// While the run goes on with the bar away: our mark and a small status capsule at the top.
    var badge: RunBadge!
    private let voiceKey = VoiceKeyMonitor()
    /// The bar's state when a voice-key hold began, kept so an aborted hold can put it back.
    private var beforeHold: (visible: Bool, text: String)?
    /// When a voice-key hold that opened the bar was last cancelled by another key (toggle).
    private var holdAbortedAt: Date?
    /// The bar came up only to ask about a payment.
    private var shownForConsent = false
    /// 14 pt margin, the 56 pt bar, a Pill gap and one Pill row (Pill.swift), 14 pt margin, plus slack for the glass edge.
    static let size = NSSize(width: 600, height: 136)
    /// Extra panel height while the Agent menu is open, for its chip rows; the panel grows downward, its top stays put.
    static let menuExtra: CGFloat = 500
    /// Extra panel width on each side while the Agent menu is open, for its levels card to the right of the
    /// card. Both sides grow, so the centred bar does not move.
    static let menuSide: CGFloat = 170
    private var expandSub: AnyCancellable?
    private var boardSub: AnyCancellable?
    private var creditsSub: AnyCancellable?
    private var scaleSub: AnyCancellable?
    var lockSub: AnyCancellable?
    /// Top-left corner the app last placed the bar at; a move away from it, outside a flight, is a user drag.
    var placedTopLeft: NSPoint?

    init(settings: AppSettings, supervisor: ServiceSupervisor) {
        self.settings = settings
        contentScale = PanelScale(settings.hudScale)
        model = HUDModel(supervisor: supervisor, settings: settings)
        panel = HUDPanel(contentRect: NSRect(origin: .zero, size: Self.size),
                         styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                         backing: .buffered, defer: false)
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = !settings.barLocked
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        let tone = BackdropTone(watching: panel) // the task rows' ink over the desktop behind the bar
        let view = ScaledContent(scale: contentScale) {
            HUDView(model: model, supervisor: supervisor, board: board, openSettings: { [weak self] in self?.onOpenSettings?() }).environmentObject(tone)
        }
        .modifier(FlightEffect(state: flight.state))
        let host = NSHostingView(rootView: LocalizedRoot { view })
        panel.contentView = host
        panel.onCancel = { [weak self] in self?.escape() }
        panel.onUserClick = { [weak self] in self?.model.focusRequest += 1 }
        panel.onNewTask = { [weak self] in self?.model.newTask() }
        panel.onScale = { [weak self] steps in self?.scale(by: steps) }
        output = OutputFloat(model: model, settings: settings) { [weak self] in self?.cardBarFrame() ?? .zero }
        output.barVisible = { [weak self] in self?.panel.isVisible ?? false }
        output.keepOut = { [weak self] in self?.model.pointMarks.boardKeepOut }
        badge = RunBadge(model: model, settings: settings, openBar: { [weak self] in self?.show(listen: settings.iconClickListens) },
                         barVisible: { [weak self] in self?.panel.isVisible ?? false })
        // Clicking elsewhere closes an idle bar, so it never keeps taking keys in the background. A notice that arrives
        // after the bar took the keys again (a slow ⌃Space: the cancelled hold hid it, the launcher reopened it) is stale.
        NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: panel, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, !self.panel.isKeyWindow, !self.model.isBusy, self.model.consent == nil, self.model.text.isEmpty else { return }
                self.hide()
            }
        }

        // A drag of the bar is remembered: the next open puts it in the same place.
        NotificationCenter.default.addObserver(forName: NSWindow.didMoveNotification, object: panel, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.noteMove() }
        }

        // @Published sinks run before the property changes, so they pass the new value on.
        expandSub = model.$expanded.removeDuplicates().sink { [weak self] open in
            Task { @MainActor in self?.resize(expanded: open) }
        }
        boardSub = board.$items.map(TaskBoard.height(for:)).removeDuplicates().sink { [weak self] rows in
            Task { @MainActor in self?.resize(rows: rows) }
        }
        creditsSub = CreditsWatch.shared.$left.map { $0 != nil }.removeDuplicates().sink { [weak self] shown in
            Task { @MainActor in self?.resize(credits: shown) }
        }
        scaleSub = settings.$hudScale.removeDuplicates().sink { [weak self] s in
            Task { @MainActor in self?.resize(scale: s) }
        }
        watchPlace()
        model.onSideEnded = { [weak self] id, ok, text in self?.board.end(id: id, ok: ok, line: text) }
        model.onStep = { [weak self] id, agent, point, label in
            guard let self else { return }
            self.companion.follow(id: id, agent: agent, point: point, label: label)
            // A direct MCP agent (`mcp:<client>`) is always its own task; any other step while the bar
            // runs is the bar's run (its planner or delegated agent), shown in the output card.
            if self.model.phase == .running, !id.hasPrefix("mcp:"), !SideTasks.isSide(id) {
                self.board.remove(id: id)
                if let point { self.output.follow(point: point) }
            } else {
                self.board.step(id: id, agent: agent, line: label)
            }
        }
        model.openAccount = { [weak self] in SettingsView.request(.account); self?.onOpenSettings?() }
        model.openVoiceSettings = { [weak self] in SettingsView.request(.voice); self?.onOpenSettings?() }
        CreditsWatch.shared.openAccount = { [weak self] in SettingsView.request(.account); self?.onOpenSettings?() }
        model.onRunStarted = { [weak self] in self?.collapse() }
        model.onSteered = { [weak self] in self?.collapse() }
        // "退出" said to the bar (HUDModel+Exit.swift): the bar collapses; "quit OpenSkydive" quits.
        model.onExitVoice = { [weak self] quitApp in
            if quitApp { NSApp.terminate(nil) } else { self?.hide() }
        }
        model.onConsent = { [weak self] allowed in self?.consentChanged(allowed) }
        model.onRunEnded = { [weak self] id in
            if let id { self?.companion.dismiss(id: id, after: 1.8) }
        }
    }

    var isVisible: Bool { panel.isVisible }

    /// A run starts or takes a correction: the bar steps aside for RunBadge (our mark and a talk capsule), in
    /// voice mode too: listening goes on, the capsule shows what is heard, and its stop control stays in reach.
    /// Summoning the bar again brings the field back, ready for typing (and listening too with listenOnOpen).
    private func collapse() {
        guard model.consent == nil else { return }
        guard panel.isVisible else { badge.sync(running: true); return }
        panel.orderOut(nil)
        DockTile.show(open: false)
        badge.sync(running: true)
    }

    /// A payment question brings the bar up without taking the keyboard (Return and Esc stay with the app in front);
    /// once it is agreed to, a bar that had stepped aside for the run does so again.
    private func consentChanged(_ allowed: Bool?) {
        guard let allowed else {
            shownForConsent = !panel.isVisible
            if shownForConsent { show(takeKey: false) }
            return
        }
        if shownForConsent, allowed || model.phase != .running { model.phase == .running ? collapse() : hide() }
        shownForConsent = false
    }

    /// The launcher right after it cancelled a voice-key hold that opened the bar (Control held past the hold time,
    /// then Space): the chord means "open for typing", never "close", whether or not the cancel hid the bar.
    func toggle() {
        if let at = holdAbortedAt, Date().timeIntervalSince(at) <= 1.5 { holdAbortedAt = nil; show(); return }
        holdAbortedAt = nil
        isVisible ? close() : show()
    }

    /// The user closes the bar (hotkey, Dock): voice mode ends with it, also while a task runs on, so a collapsed
    /// bar never keeps the microphone open (and RunBadge's "Listening" capsule never stays up).
    private func close() {
        model.refuseConsent("closed")
        if model.isListening { model.endVoice(send: false) }
        hide()
    }

    /// `takeKey` is true when the user summoned the bar: it then receives typing while another app
    /// stays frontmost. Scripted opens pass false so they never capture the user's keystrokes.
    /// The pointer's context is noted before the bar appears, so "this" means what the user was
    /// pointing at, not the bar. `anchor` (a Dock click) makes the bar fly up out of that point.
    /// `listen` overrides listenOnOpen: an icon click follows AppSettings.iconClickListens.
    func show(takeKey: Bool = true, from anchor: NSPoint? = nil, listen: Bool? = nil) {
        model.capturePointer()
        position()
        let target = anchor.map { flight.prepare(panel, from: $0) }
        // A plain open stops a close still flying, which would otherwise order the reopened bar out.
        if anchor == nil { flight.cancel(); flight.anchor = nil }
        panel.allowsKey = takeKey
        if !takeKey, panel.isKeyWindow { panel.resignKey() }
        panel.orderFrontRegardless()
        if takeKey { panel.makeKey(); model.focusRequest += 1 }
        if let target { flight.launch(panel, to: target) }
        DockTile.show(open: true)
        badge.sync()
        output.barChanged()
        CreditsWatch.shared.barOpened()
        // Listening also opens during a run, so the user can steer it by voice; scripted opens never listen.
        if takeKey, listen ?? settings.listenOnOpen, !model.isListening, SpeechInput.hasAudioInput { model.toggleListening() }
    }

    /// Closes the bar; one opened from the Dock flies back into the Dock tile.
    func hide() {
        flight.land(panel) { [panel, weak self] in
            panel.orderOut(nil)
            CreditsWatch.shared.barClosed()
            DockTile.show(open: false)
            self?.badge.sync()
            self?.output.barChanged()
        }
    }

    /// A Dock click toggles the bar with the anchor animation. The click can close an idle bar on its own
    /// (it takes the keyboard away), so a click just after a close is not read as a request to reopen.
    func dockClicked(at point: NSPoint) {
        if isVisible {
            if !flight.isLanding { close() }
        } else if Date().timeIntervalSince(flight.landedAt) > 0.3 {
            show(from: point, listen: settings.iconClickListens)
        }
    }

    /// The voice key works anywhere: a tap opens the bar and starts voice mode (it stays on until
    /// stopped), or ends it and sends the take in progress; a hold talks until the key is released.
    /// While the bar's task runs, a tap is the Stop button: it stops the task and voice mode; a hold still steers it.
    /// What a tap of the voice key does (ScriptedVoiceTaps).
    func tapVoiceKey() { voiceKey.onTap() }

    func watchVoiceKey(_ key: VoiceKey) {
        voiceKey.onTap = { [weak self] in
            guard let self else { return }
            // While a payment question is open the key opens or ends listening for the answer.
            if self.model.consent != nil { self.model.toggleListening(); return }
            if self.model.phase == .running {
                // A correction take in progress is dropped with the run it was meant for; listening does not restart.
                self.model.stopRunAndVoice()
                return
            }
            self.model.isListening ? self.model.toggleListening() : self.startVoice()
        }
        voiceKey.onHoldStart = { [weak self] in
            guard let self, !self.model.isListening else { return }
            self.beforeHold = (self.isVisible, self.model.text)
            // The answer to a payment question is spoken without taking the keyboard from the app in front.
            if self.model.consent != nil { self.model.startVoice(continuous: false) } else { self.startVoice(continuous: false) }
        }
        voiceKey.onHoldEnd = { [weak self] in
            guard let self, self.model.isListening else { return }
            self.model.toggleListening()
        }
        // A key pressed during the hold (a slow ⌃C) means it was a shortcut, not speech: drop the
        // take, restore the draft and close the bar if the hold opened it.
        voiceKey.onHoldAbort = { [weak self] in
            guard let self, let before = self.beforeHold else { return }
            self.beforeHold = nil
            if self.model.consent != nil { self.model.endVoice(send: false); return } // a shortcut is no answer to a payment
            if self.model.isListening { self.model.stop() }
            self.model.text = before.text; self.model.fieldHeard = false // what was in the field before the take
            self.holdAbortedAt = before.visible ? nil : Date() // the launcher may follow (toggle)
            if !before.visible, !self.model.isBusy { self.hide() }
        }
        voiceKey.watch(key)
    }

    /// Brings the bar up (it keeps its place when already open) and starts listening.
    private func startVoice(continuous: Bool = true) {
        // During a run the bar stays put away: RunBadge's capsule shows what is heard, and a take steers the run.
        if !isVisible, model.phase == .running {
            model.startVoice(continuous: continuous)
            return
        }
        if !isVisible {
            show()
        } else if !panel.isKeyWindow {
            panel.allowsKey = true
            panel.makeKey()
            model.focusRequest += 1
        }
        model.startVoice(continuous: continuous)
    }

    /// Esc stops listening first, then the run; with nothing going on it closes the bar.
    private func escape() {
        if model.isBusy || model.consent != nil { model.stop() } else { hide() }
    }

    /// ⌘= / ⌘- step the bar's size; 0 (⌘0) puts it back to the design size.
    func scale(by steps: Int) {
        settings.hudScale = steps == 0 ? 1 : HUDScale.stepped(settings.hudScale, by: steps)
    }

    /// The bar, its status row (taller while the Agent menu is open), the credits strip and one row per other task, times the bar's scale.
    func panelSize(expanded: Bool? = nil, rows: CGFloat? = nil, scale: Double? = nil, credits: Bool? = nil) -> NSSize {
        let s = CGFloat(scale ?? settings.hudScale)
        let h = Self.size.height + ((expanded ?? model.expanded) ? Self.menuExtra : 0) + (rows ?? TaskBoard.height(for: board.items))
            + ((credits ?? (CreditsWatch.shared.left != nil)) ? CreditsWatch.rowHeight : 0)
        let w = Self.size.width + ((expanded ?? model.expanded) && model.menuOpen ? 2 * Self.menuSide : 0)
        return NSSize(width: (w * s).rounded(), height: (h * s).rounded())
    }

    /// The top stays put; a new width (a new scale) keeps the bar's horizontal centre.
    private func resize(expanded: Bool? = nil, rows: CGFloat? = nil, scale: Double? = nil, credits: Bool? = nil) {
        let size = panelSize(expanded: expanded, rows: rows, scale: scale, credits: credits)
        contentScale.set(scale ?? settings.hudScale)
        var f = panel.frame
        guard abs(f.height - size.height) > 0.5 || abs(f.width - size.width) > 0.5 else { return }
        f.origin.x = f.midX - size.width / 2
        f.origin.y = f.maxY - size.height
        f.size = size
        // A larger bar at the edge of its screen stays whole; an open menu's extra room is no part of it.
        if scale != nil, !model.expanded, let vf = panel.screen?.visibleFrame {
            f = HUDPlacement.rect(BarMove.clamped(NSPoint(x: f.minX, y: f.maxY), size: size, in: vf), size)
        }
        let corner = NSPoint(x: f.minX, y: f.maxY)
        // A bar the user placed stays centred on its place at the new size, on later opens too. The menu's
        // wider panel is not a new place.
        if let was = placedTopLeft, abs(corner.x - was.x) > 0.5 || abs(corner.y - was.y) > 0.5 {
            placedTopLeft = corner // so noteMove does not take this move for a drag
            if scale != nil, HUDPlacement.saved != nil { HUDPlacement.save(topLeft: corner) }
        }
        panel.setFrame(f, display: true, animate: false)
    }

    /// Where the user last dragged the bar, else top centre of the screen under the pointer (HUDPlacement).
    private func position() {
        let size = panelSize()
        contentScale.set(settings.hudScale)
        let f = HUDPlacement.frame(for: size)
        placedTopLeft = NSPoint(x: f.minX, y: f.maxY)
        panel.setFrame(f, display: true)
    }

    /// Stores the bar's corner after a user drag. Moves made by position(), resize() (the top stays) and the
    /// Dock flight are skipped.
    private func noteMove() {
        guard panel.isVisible, !flight.isFlying else { return }
        let corner = NSPoint(x: panel.frame.minX, y: panel.frame.maxY)
        if let placed = placedTopLeft, abs(placed.x - corner.x) < 0.5, abs(placed.y - corner.y) < 0.5 { return }
        if settings.barLocked { return } // not a drag: macOS moved the panel, such as off a display that went away
        placedTopLeft = corner
        HUDPlacement.save(topLeft: corner)
    }
}
