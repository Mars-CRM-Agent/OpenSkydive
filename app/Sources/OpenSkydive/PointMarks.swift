// Point shots from the command bar (docs/point-shots.md), only once the user asked to mark ("标注一下",
// "圈一下这里"; MarkIntent.swift) and until that request is handled or they say "关闭标注". While marking, a
// pointing word in what is heard so far ("这个", "这里", "this", "here") or a click anywhere takes a shot
// where the pointer is at that moment: the service (POST /point) captures the display, rings the spot and keeps the
// files. The click is only observed (a global monitor never consumes it, so the app under the pointer
// still gets it), nothing moves, and nothing is typed. The take's shots go with it as context.point,
// with the forward mode chosen in Settings. Each shot shows on screen as it is taken (PointOverlay).
import AppKit

@MainActor
final class PointMarks {
    /// The batch the take's shots joined (from the first shot's answer).
    private(set) var batch: String?
    /// Shots asked for in this take, answered or not.
    private var taken = 0
    private var monitor: Any?
    /// Whether the user asked to mark: until then no click is watched and no word takes a shot.
    private var session = MarkSession()
    private var lastShot = Date.distantPast
    private let model: HUDModel
    private let overlay = PointOverlay()
    /// Rings the planner drew (mark_screen): their own overlay, so a take that begins or ends never clears them.
    private let circles = PointOverlay()

    /// The screen board (mark_screen items): kept until cleared, hidden while its page is not in front (BoardWatch).
    private let boards = BoardOverlay()
    /// The board as the result card avoids it (OutputFloat).
    var boardKeepOut: BoardKeepOut? { boards.keepOut() }
    private lazy var boardWatch = BoardWatch(overlay: boards) { [weak self] reason in self?.model.boardCleared(reason) }

    init(model: HUDModel) { self.model = model }

    /// A mark event, shown whoever's run it is: true when it was one.
    func take(_ event: AgentEvent) -> Bool {
        switch event {
        case .mark(_, let at, let label, let seconds, let strokes): circle(at, label: label, seconds: seconds, strokes: strokes)
        case .board(_, let drawing, let clear): board(drawing, clear: clear)
        default: return false
        }
        return true
    }

    /// The planner wrote on the screen (src/point/board-mark.js), or asked to wipe it.
    func board(_ drawing: BoardDrawing?, clear: Bool) {
        if clear, drawing == nil { boards.clear(); boardWatch.stop(); return }
        guard let drawing else { return }
        boards.add(drawing, clearFirst: clear)
        boardWatch.start()
    }

    /// A take starts. Marking the user asked for in a bare earlier take ("我来标注") carries on, with its batch.
    func begin() {
        session.begin()
        if session.armed { return }
        batch = nil
        taken = 0
        overlay.clear()
    }

    /// What is heard so far changed: a request to mark starts marking, a stop ends it and clears the marks,
    /// and while marking a new pointing word takes a shot.
    func heardSoFar(_ text: String) {
        let step = session.heard(text, words: model.settings.pointShots)
        if step.clear { overlay.clear(); circles.clear() }
        watchClicks(session.armed || model.settings.pointClickMarks)
        if step.shoot { shoot(source: "voice") }
        if session.armed || model.settings.pointShots { overlay.heard(text.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }

    /// The take ends with `heard`: whether to send it, and its shots as context.point. A bare request to mark
    /// or to stop is the bar's own and is not sent; marking then carries on (or stops) into the next take.
    /// A shot still on its way has no batch yet: "taken" tells the service to wait for it.
    func finish(_ heard: String) -> (send: Bool, point: [String: Any]?) {
        let send = session.end(heard)
        watchClicks(session.armed || model.settings.pointClickMarks)
        if session.armed { return (send, nil) }
        defer { batch = nil; taken = 0 }
        overlay.finish()
        var out: [String: Any] = ["mode": model.settings.pointForwardMode]
        if let batch { out["batch"] = batch } else if taken > 0 { out["taken"] = taken }
        return (send, out)
    }

    /// A global click monitor only while marking; it never consumes the click.
    private func watchClicks(_ on: Bool) {
        if on, monitor == nil {
            monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown]) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.session.click(enabled: self.model.settings.pointClickMarks) else { return }
                    self.shoot(source: "click")
                }
            }
        } else if !on, let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
    }

    /// The planner marked a spot (src/point/mark.js): a numbered ring, or its pen strokes, with `label` under it,
    /// gone after `seconds`.
    func circle(_ at: CGPoint, label: String?, seconds: Double, strokes: [[CGPoint]] = []) {
        circles.add(circles.count + 1, at: at, words: label ?? "", strokes: strokes)
        circles.finish(after: max(2, min(30, seconds)))
    }

    /// Voice mode ended: marking ends with it, and rings still on screen fade.
    func end() {
        session.stop()
        watchClicks(false)
        overlay.finish()
    }

    private func shoot(source: String) {
        // A pointer over the bar itself is not pointing at anything (PointerContext returns nil there).
        guard Date().timeIntervalSince(lastShot) > 0.4, let ctx = PointerContext.capture() else { return }
        lastShot = Date()
        taken += 1
        // early: the service answers once the raw capture is on disk, and the ring shows then.
        var body: [String: Any] = ["x": Int(ctx.point.x.rounded()), "y": Int(ctx.point.y.rounded()), "source": source, "early": true]
        let said = model.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !said.isEmpty { body["said"] = said }
        if let name = ctx.appName ?? ctx.bundleID { body["app"] = name }
        if let title = ctx.windowTitle { body["window"] = title }
        if let batch { body["batch"] = batch }
        let client = model.client, at = ctx.point
        Task { [weak self] in
            guard let r = await client.point(body) else { return }
            guard let self else { return }
            if self.batch == nil { self.batch = r.batch }
            self.overlay.add(r.n, at: at, words: said)
            if !self.session.taking, !self.session.armed { self.overlay.finish() } // the take ended first: fade it here
            self.model.pointShot(r.n)
        }
    }
}

extension AgentClient {
    /// POST /point: one shot; nil when the service could not take it.
    func point(_ body: [String: Any]) async -> (batch: String, n: Int)? {
        guard let (status, json) = try? await post("point", body, timeout: 20), (200..<300).contains(status),
              let batch = json["batch"] as? String else { return nil }
        return (batch, (json["mark"] as? [String: Any])?["n"] as? Int ?? 1)
    }

    /// GET /point: the folder point shots are kept in.
    func pointFolder() async -> String? {
        var req = URLRequest(url: base.appendingPathComponent("point"), timeoutInterval: 5)
        req.httpMethod = "GET"
        guard let (data, _) = try? await URLSession.shared.data(for: req),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["folder"] as? String
    }
}

extension HUDModel {
    /// A shot was kept: the listening line says so for a moment, then shows the language again.
    func pointShot(_ n: Int) {
        guard isListening else { return }
        let line = listeningLanguage, local = listeningLocalModel, saved = String(ui: "Point shot \(n) saved")
        listeningLanguage = saved
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if let self, self.listeningLanguage == saved { self.listeningLanguage = line; self.listeningLocalModel = local }
        }
    }
}

extension HUDModel {
    /// The board was cleared because its page scrolled or moved (BoardWatch): the bar says so in one short line,
    /// so the user knows saying it again redraws it. A wipe the user asked for (Esc) needs no line.
    func boardCleared(_ reason: BoardWatch.Reason) {
        guard reason != .user, phase != .running else { return }
        let line = AppLanguage.answering(AppLanguage.lastAnswer) {
            reason == .scrolled
                ? String(ui: "The page scrolled, so the writing was cleared. Say it again to redraw it.")
                : String(ui: "The window moved, so the writing was cleared. Say it again to redraw it.")
        }
        phase = .finished(true)
        activity = line
        note(line)
    }
}
