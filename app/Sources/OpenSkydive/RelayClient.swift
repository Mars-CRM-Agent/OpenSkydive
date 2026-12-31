// Settings > Model > Relays and custom APIs talks to the service's /providers routes (src/provider-ops.js), the
// same code an agent reaches over MCP (execute_action providers.*): one write path, so a provider an agent
// added shows up here and a switch made here applies to the next click and task without a restart.
// A key typed here goes to the service once, in the request body to 127.0.0.1, and is never shown again.
import Foundation

struct RelayProvider: Decodable, Identifiable, Equatable {
    var id: String { name }
    let name: String
    let base_url: String?
    let model: String?
    let convention: String?
    /// "openai" (Chat Completions) or "anthropic" (Messages); the service converts the latter (src/relay/).
    var format: String? = nil
    /// Providers tried in order when this one fails (src/relay/chain.js).
    var fallbacks: [String]? = nil
    /// Where the key comes from: saved, app, env, config, command or none (src/providers.js keySource).
    let key: String
    /// "vision" and/or "planner" when it serves them now.
    let in_use: [String]
    /// The maker whose mark the card shows (src/model-brand.js); nil keeps the initials tile.
    var brand: String? = nil

    var host: String { base_url.flatMap { URL(string: $0)?.host } ?? base_url ?? "" }
}

struct RelayList: Decodable {
    let ok: Bool?
    let vision: String?
    let planner: String?
    let planner_note: String?
    let providers: [RelayProvider]?
    let error: String?
}

struct RelayTest: Decodable, Equatable {
    let ok: Bool?
    let status: Int?
    let ms: Int?
    let reply: String?
    let error: String?
    let hint: String?
    var reason: String? = nil
    let models: [String]?
    let model_listed: Bool?
    /// The format that answered (with format auto, the one detected) and "bearer" when the key went as a bearer token.
    var format: String? = nil
    var auth: String? = nil
}

/// The answer of providers.set: what was saved, the test when it switched, and the list after it.
struct RelaySetResult: Decodable {
    let ok: Bool?
    let error: String?
    /// A refused input's code and the values it names (src/providers.js ProviderInputError), worded by RelayInputError.
    var code: String? = nil
    var params: [String: String]? = nil
    let test: RelayTest?
    let switched: String?
    let note: String?
}

enum RelayClient {
    static func list(_ base: URL) async -> RelayList? {
        guard let (data, _) = try? await URLSession.shared.data(from: base.appendingPathComponent("providers")) else { return nil }
        return try? JSONDecoder().decode(RelayList.self, from: data)
    }

    /// POST /providers/<op> with a JSON body; nil when the service does not answer (or is too old to know the route).
    static func post<T: Decodable>(_ base: URL, _ op: String, _ body: [String: Any], as: T.Type, timeout: TimeInterval = 45) async -> T? {
        var req = URLRequest(url: base.appendingPathComponent("providers/\(op)"))
        req.httpMethod = "POST"
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    static func test(_ base: URL, _ body: [String: Any]) async -> RelayTest? { await post(base, "test", body, as: RelayTest.self) }
    static func set(_ base: URL, _ body: [String: Any]) async -> RelaySetResult? { await post(base, "set", body, as: RelaySetResult.self) }
    static func use(_ base: URL, _ name: String) async -> RelayList? { await post(base, "use", ["name": name, "for": "both"], as: RelayList.self) }
    static func remove(_ base: URL, _ name: String) async -> RelayList? { await post(base, "remove", ["name": name], as: RelayList.self) }

    /// The prompt behind "Let an agent set it up": placeholders, never a key, and this service's MCP address.
    static func agentPrompt(port: Int) -> String {
        String(ui: "Set up a relay (中转站) API for OpenSkydive. Base URL: <BASE_URL>. API key: <API_KEY>. Model: <MODEL>. Use OpenSkydive's MCP tools (its server is http://127.0.0.1:\(String(port))/mcp): call execute_action with action_id providers.set and input {name: a short name for this relay, base_url, api_key, model, use: true}. It works for OpenAI-format and Anthropic-format relays: it finds the format by itself (or pass format: openai or anthropic). It saves the relay, tests the connection and switches OpenSkydive to it when the test passes. If the test fails, tell me test.error and test.hint. If test.model_listed is false, show me the names in test.models and ask which one to use. Never repeat the key back to me. Finally call execute_action with action_id providers.list and tell me which provider now serves vision and which one plans.")
    }
}
