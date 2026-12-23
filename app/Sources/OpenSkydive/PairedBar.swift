// The app's side of pairing and of command bars a paired app opens (docs/clients/pairing.md). It holds the service's
// /ui/stream with the key in <state>/ui-key.json, shows the pairing window for `pair` events, opens the bar for
// `bar_open` (text filled in, never sent; voice mode listens with the bar's own listening state) and reports the bar's
// state. While such a bar is open, what the user sends goes to POST /ui/bar/submit, where every step waits for the
// paired app's approval.
import AVFoundation
import AppKit
import Foundation

@MainActor
final class PairedBar {
    static let shared = PairedBar()

    private(set) var base: URL?
    private weak var hud: HUDController?
    private var stream: Task<Void, Never>?
    /// The bar session a paired app opened, while that bar is open.
    private(set) var session: (id: String, client: String, region: String)?
    var onPair: ((PairRequest) -> Void)?
    var onPairClosed: ((String) -> Void)?

    struct PairRequest: Identifiable, Equatable {
        let id: String
        let clientName: String
        let code: String
        let expires: Date
        /// What it asked for (src/pair/store.js SCOPES); "mcp" is called out in the window.
        var scopes: [String] = []
    }

    func start(base: URL, hud: HUDController) {
        self.base = base
        self.hud = hud
        stream?.cancel()
        stream = Task { [weak self] in await self?.listen() }
    }

    static func key() -> String? {
        let url = StateDir.url.appendingPathComponent("ui-key.json")
        guard let data = try? Data(contentsOf: url), let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return o["key"] as? String
    }

    private func listen() async {
        while !Task.isCancelled {
            if let base, let key = Self.key() {
                var req = URLRequest(url: base.appendingPathComponent("ui/stream"))
                req.setValue(key, forHTTPHeaderField: "X-OpenSkydive-UI-Key")
                req.timeoutInterval = 3600
                if let (bytes, response) = try? await URLSession.shared.bytes(for: req), (response as? HTTPURLResponse)?.statusCode == 200 {
                    do {
                        for try await line in bytes.lines where line.hasPrefix("data: ") {
                            guard let data = line.dropFirst(6).data(using: .utf8),
                                  let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                            handle(o)
                        }
                    } catch { /* the service restarted: reconnect */ }
                }
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }

    private func handle(_ o: [String: Any]) {
        switch o["type"] as? String {
        case "pair":
            guard let id = o["pair_id"] as? String, let code = o["code"] as? String else { return }
            let ttl = o["expires_in"] as? Double ?? 120
            onPair?(PairRequest(id: id, clientName: o["client_name"] as? String ?? "?", code: code, expires: Date().addingTimeInterval(ttl), scopes: o["scopes"] as? [String] ?? []))
        case "pair_closed":
            if let id = o["pair_id"] as? String { onPairClosed?(id) }
        case "bar_open":
            open(o)
        case "bar_close":
            // The service ended a Mars-owned bar (Mars signed out, the pairing was removed): close it, quietly.
            if let id = o["bar_session"] as? String, session?.id == id { session = nil; hud?.hide() }
        default: break
        }
    }

    private func open(_ o: [String: Any]) {
        guard let id = o["bar_session"] as? String, let hud else { return }
        let missing = [Permission.accessibility, .screen].filter { !$0.granted }.map { $0 == .screen ? "screen_recording" : "accessibility" }
        if !missing.isEmpty {
            Task { await post("ui/bar/state", ["bar_session": id, "error": "permission_needed", "missing": missing]) }
            return
        }
        session = (id, o["client_name"] as? String ?? "", o["region"] as? String ?? "intl")
        if let prefill = o["prefill"] as? String, !prefill.isEmpty { hud.model.text = prefill }
        hud.show(takeKey: o["focus"] as? Bool ?? true, listen: false)
        var mic = "off"
        if o["mode"] as? String == "voice" {
            if Permission.microphone.granted {
                if !hud.model.isListening { hud.model.toggleListening() }
                mic = "listening"
            } else {
                mic = "permission_needed"
            }
        }
        Task { await post("ui/bar/state", ["bar_session": id, "state": "shown", "mic": mic]) }
    }

    /// The bar closed: the paired app's session ends with it.
    func barHidden() {
        guard let id = session?.id else { return }
        session = nil
        Task { await post("ui/bar/state", ["bar_session": id, "state": "hidden"]) }
    }

    /// A send from a bar a paired app opened (AgentClient.run): nil when no such bar is open.
    func submit(_ instruction: String, context: [String: Any]?) async -> AgentStart? {
        guard let id = session?.id else { return nil }
        var body: [String: Any] = ["bar_session": id, "instruction": instruction]
        if let context { body["context"] = context }
        guard let (status, json) = await post("ui/bar/submit", body) else { return .unavailable(String(ui: "the service is not reachable")) }
        if (200..<300).contains(status), let run = json["run_id"] as? String { return .started(run) }
        if status == 410 { session = nil }
        return .unavailable(json["message"] as? String ?? "HTTP \(status)")
    }

    func decide(_ pairID: String, allow: Bool) async { _ = await post("ui/pair/decide", ["pair_id": pairID, "allow": allow]) }

    func paired() async -> [PairedApp] {
        guard let (status, json) = await call("GET", "ui/paired", nil), status == 200, let list = json["clients"] as? [[String: Any]] else { return [] }
        return list.compactMap(PairedApp.init)
    }

    func revoke(_ id: String) async { _ = await post("ui/paired/revoke", ["id": id]) }

    @discardableResult
    private func post(_ path: String, _ body: [String: Any]) async -> (Int, [String: Any])? { await call("POST", path, body) }

    private func call(_ method: String, _ path: String, _ body: [String: Any]?) async -> (Int, [String: Any])? {
        guard let base, let key = Self.key() else { return nil }
        var req = URLRequest(url: base.appendingPathComponent(path))
        req.httpMethod = method
        req.timeoutInterval = 10
        req.setValue(key, forHTTPHeaderField: "X-OpenSkydive-UI-Key")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        guard let (data, response) = try? await URLSession.shared.data(for: req), let http = response as? HTTPURLResponse else { return nil }
        return (http.statusCode, (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:])
    }
}

struct PairedApp: Identifiable, Equatable {
    let id: String
    let name: String
    let platform: String?
    let scopes: [String]
    let created: String

    init?(_ o: [String: Any]) {
        guard let id = o["id"] as? String else { return nil }
        self.id = id
        name = o["client_name"] as? String ?? o["client"] as? String ?? id
        platform = o["platform"] as? String
        scopes = o["scopes"] as? [String] ?? []
        created = String((o["created_at"] as? String ?? "").prefix(10))
    }

    init(id: String, name: String, platform: String?, scopes: [String], created: String) {
        (self.id, self.name, self.platform, self.scopes, self.created) = (id, name, platform, scopes, created)
    }
}
