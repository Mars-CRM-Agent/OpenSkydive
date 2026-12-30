// The two models /health reports (src/status.js) and how the command bar labels them:
//   MCP    the vision model behind the MCP tools, the last MCP client and the token quota
//   Agent  the built-in agent's planner: a local, hosted or streaming (realtime) model
import Foundation

struct ModelStatus: Decodable, Equatable {
    struct Client: Decodable, Equatable { var name: String }
    struct Quota: Decodable, Equatable { var kind: String; var remaining: Int?; var limit: Int? }
    struct Tokens: Decodable, Equatable { var used: Int?; var quota: Quota? }
    struct MCP: Decodable, Equatable {
        var provider: String?
        var model: String?
        var client: Client?
        var tokens: Tokens?
    }
    struct Agent: Decodable, Equatable { var provider: String?; var model: String?; var kind: String?; var source: String? }

    var mcp: MCP?
    var agent: Agent?

    /// "qwen4 · unlimited", "vl-max · 41.2k left · 1k used".
    var mcpLabel: String {
        let model = mcp?.model ?? mcp?.provider ?? String(ui: "model")
        let quota: String
        switch mcp?.tokens?.quota?.kind {
        case "unlimited": quota = String(ui: "unlimited")
        case "remaining": quota = String(ui: "\(Self.short(mcp?.tokens?.quota?.remaining ?? 0)) left")
        default: quota = String(ui: "quota unknown")
        }
        let used = mcp?.tokens?.used.map { String(ui: " · \(Self.short($0)) used") } ?? ""
        return "\(model) · \(quota)\(used)"
    }

    var mcpHelp: String {
        var s = String(ui: "MCP tools use \(mcp?.model ?? "?") (\(mcp?.provider ?? "?")).")
        if let c = mcp?.client?.name { s += String(ui: " Last MCP client: \(c).") }
        if let q = mcp?.tokens?.quota, q.kind == "remaining", let limit = q.limit {
            s += String(ui: " Token quota: \(String(q.remaining ?? 0)) of \(String(limit)) left in the provider's current window.")
        } else if mcp?.tokens?.quota?.kind == "unlimited" {
            s += String(ui: " Served locally: no token quota.")
        }
        return s
    }

    /// "qwen4 · local", "gemini-3.1-flash-live-preview · streaming".
    /// With a source (cloud, local, key, live: src/status.js), the Agent menu's word for it.
    var agentLabel: String {
        let name = agent?.model ?? agent?.provider ?? String(ui: "model")
        guard let a = agent, let source = a.source, a.kind != "mcp" else { return "\(name) · \(localizedLookup(agent?.kind ?? "local"))" }
        return "\(name) · \(MenuNames.source(DeciderStatus.Provider(name: a.provider ?? "", model: name, kind: a.kind ?? "", source: source)))"
    }

    var agentSymbol: String {
        switch agent?.kind {
        case "streaming": return "waveform"
        case "hosted": return "cloud"
        default: return "cpu"
        }
    }

    static func short(_ n: Int) -> String {
        switch n {
        case 1_000_000...: return String(format: "%.1fM", Double(n) / 1_000_000)
        case 1_000...: return String(format: "%.1fk", Double(n) / 1_000).replacingOccurrences(of: ".0k", with: "k")
        default: return "\(n)"
        }
    }
}

struct DeciderStatus: Decodable, Equatable {
    struct Bridge: Decodable, Equatable, Identifiable {
        var id: Int
        var client: String
        var model: String?
        var active: Bool
        var label: String { model.map { "\(client) (\($0))" } ?? client }
    }
    struct Provider: Decodable, Equatable, Identifiable {
        var name: String
        var model: String
        var kind: String
        /// Thinking levels this provider takes, and the one it runs at ("" when none); optional for older services.
        var levels: [String]?
        var level: String?
        /// Where it runs: cloud, local, key (the user's own API key or a relay) or live (src/agent/decider.js).
        var source: String?
        /// A live video service's display name (Gemini Live, Doubao Seed-Realtime 1.0, Mars-Live 1.0).
        var label: String?
        /// A live video service on the user's own key with no key yet: the menu opens Settings > Model for it (issue #246).
        /// Its "realtime" kind (gemini-live, doubao), which Settings > Model > Live video opens on.
        var needs_key: String?
        /// A local planner model whose server does not answer (reach.js): the menu says "Not running" and opens Settings > Model.
        var down: Bool?
        var id: String { name }
    }
    var decider: String
    var provider: String
    /// Live video on, and the service it runs on (or would turn on with); optional for older services.
    var realtime: Bool?
    var live_provider: String?
    var claude_model: String?
    /// Claude Code decider's effort and the choices for the menu (applied when the session next starts).
    var claude_effort: String?
    var claude_models: [String]?
    var claude_efforts: [String]?
    var delegating: Bool
    var bridges: [Bridge]
    var providers: [Provider]
}
