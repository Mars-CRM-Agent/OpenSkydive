// Point shots from the command bar (docs/point-shots.md). While the bar listens, a pointing word in
// what is heard so far ("这个", "这里", "this", "here") or a click anywhere takes a shot where the pointer
// is at that moment: the service (POST /point) captures the display, rings the spot and keeps the
// files. The click is only observed (a global monitor never consumes it, so the app under the pointer
// still gets it), nothing moves, and nothing is typed. The take's shots go with it as context.point,
// with the forward mode chosen in Settings. Each shot shows on screen as it is taken (PointOverlay).
import AppKit

/// The pointing words the service also uses (src/point/deixis.js), counted in a take's text.
enum PointWords {
    private static let zh = ["这个", "那个", "这里", "那里", "这儿", "那儿", "这边", "那边", "这块", "那块", "这张", "那张", "此处",
                             "這個", "那個", "這裡", "那裡", "這兒", "這邊", "這塊", "這張"]
    private static let en = try! NSRegularExpression(pattern: "\\b(this|these|here|there(?!\\s+(is|are|was|were|will|has|have)\\b))\\b",
                                                     options: [.caseInsensitive])

    static func count(_ text: String) -> Int {
        var n = 0
        for w in zh { n += text.components(separatedBy: w).count - 1 }
        // "那个" opening a take is a filler ("那个，帮我…"), not a point.
        let t = text.trimmingCharacters(in: .whitespaces)
        if (t.hasPrefix("那个") || t.hasPrefix("那個")), t.count > 2, "，, ".contains(t[t.index(t.startIndex, offsetBy: 2)]) { n -= 1 }
        n += en.numberOfMatches(in: text, range: NSRange(text.startIndex..., in: text))
        return max(0, n)
    }
}

@MainActor
final class PointMarks {
    /// The batch the take's shots joined (from the first shot's answer).
    private(set) var batch: String?
    private var heard = 0
    /// Shots asked for in this take, answered or not.
    private var taken = 0
    private var monitor: Any?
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

    /// A take starts: count words afresh and, when clicks mark, watch for them.
    func begin() {
        batch = nil
        heard = 0
        taken = 0
        overlay.clear()
        guard model.settings.pointClickMarks, monitor == nil else { return }
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown]) { [weak self] _ in
            Task { @MainActor in self?.shoot(source: "click") }
        }
    }

    /// What is heard so far changed: a new pointing word takes a shot.
    func heardSoFar(_ text: String) {
        guard model.settings.pointShots else { return }
        let n = PointWords.count(text)
        if n > heard { heard = n; shoot(source: "voice") }
        overlay.heard(text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// The take ends: its shots, as context.point for the request, and the batch is handed over.
    /// A shot still on its way has no batch yet: "taken" tells the service to wait for it.
    func finish() -> [String: Any]? {
        defer { batch = nil; heard = 0; taken = 0 }
        overlay.finish()
        guard model.settings.pointShots || taken > 0 else { return nil }
        var out: [String: Any] = ["mode": model.settings.pointForwardMode]
        if let batch { out["batch"] = batch } else if taken > 0 { out["taken"] = taken }
        return out
    }

    /// The planner marked a spot (src/point/mark.js): a numbered ring, or its pen strokes, with `label` under it,
    /// gone after `seconds`.
    func circle(_ at: CGPoint, label: String?, seconds: Double, strokes: [[CGPoint]] = []) {
        circles.add(circles.count + 1, at: at, words: label ?? "", strokes: strokes)
        circles.finish(after: max(2, min(30, seconds)))
    }

    /// Voice mode ended: stop watching clicks.
    func end() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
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
        let line = listeningLanguage, saved = String(ui: "Point shot \(n) saved")
        listeningLanguage = saved
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if let self, self.listeningLanguage == saved { self.listeningLanguage = line }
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
