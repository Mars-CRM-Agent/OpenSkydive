// Local HTTP/SSE client for high-risk app authorization prompts and permanent grant management
// (src/consent/routes.js). Every request carries X-OpenSkydive-Consent-Key from consent-key.json
// in the state directory so only the OpenSkydive app can answer prompts or revoke grants.
import Foundation

struct HighRiskConsent: Equatable {
    let id: String
    let runID: String?
    let appID: String
    let appName: String
    let riskKind: String
    let text: String
    let detail: String
    let expiresIn: Int
}

struct HighRiskGrant: Identifiable, Decodable, Equatable {
    let id: String
    let name: String
    let kind: String
    let grantedAt: String
}

enum ConsentEvent {
    case asked(HighRiskConsent)
    case closed(id: String, allowed: Bool)
}

struct ConsentClient {
    let base: URL

    private static func key() -> String? {
        guard let data = try? Data(contentsOf: StateDir.url.appendingPathComponent("consent-key.json")),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        return json["key"] as? String
    }

    private func request(_ path: String, timeout: TimeInterval) -> URLRequest? {
        guard let key = Self.key() else { return nil }
        var req = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: timeout)
        req.setValue(key, forHTTPHeaderField: "X-OpenSkydive-Consent-Key")
        return req
    }

    @discardableResult
    private func post(_ path: String, _ body: [String: Any], timeout: TimeInterval = 5) async -> [String: Any]? {
        guard var req = request(path, timeout: timeout) else { return nil }
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    func answer(_ id: String, decision: String, reason: String? = nil) async {
        var body: [String: Any] = ["consent_id": id, "decision": decision]
        if let reason { body["reason"] = reason }
        await post("ui/consent", body)
    }

    func listGrants() async -> [HighRiskGrant]? {
        struct Body: Decodable { let grants: [HighRiskGrant] }
        guard let req = request("ui/consent/grants", timeout: 5),
              let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(Body.self, from: data).grants
    }

    func revokeGrant(_ appID: String) async -> Bool {
        guard let json = await post("ui/consent/revoke", ["app_id": appID]) else { return false }
        return (json["revoked"] as? Bool) ?? false
    }

    func events() -> AsyncStream<ConsentEvent> {
        AsyncStream { continuation in
            let task = Task {
                while !Task.isCancelled {
                    if let req = request("ui/consent/stream", timeout: 60 * 60 * 24) {
                        do {
                            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                            if (resp as? HTTPURLResponse)?.statusCode == 200 {
                                for try await line in bytes.lines {
                                    if line.hasPrefix("data:"), let ev = Self.decode(String(line.dropFirst(5))) {
                                        continuation.yield(ev)
                                    }
                                }
                                continuation.yield(.closed(id: "", allowed: false))
                            }
                        } catch { /* service restarting or unavailable; retry below */ }
                    }
                    try? await Task.sleep(for: .seconds(1))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    static func decode(_ payload: String) -> ConsentEvent? {
        guard let data = payload.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = obj["consent_id"] as? String,
              let type = obj["type"] as? String else { return nil }
        switch type {
        case "consent":
            guard (obj["kind"] as? String) == "high_risk_app" else { return nil }
            return .asked(HighRiskConsent(
                id: id,
                runID: obj["run_id"] as? String,
                appID: (obj["app_id"] as? String) ?? "",
                appName: (obj["app_name"] as? String) ?? "",
                riskKind: (obj["risk_kind"] as? String) ?? "sensitive",
                text: (obj["text"] as? String) ?? "",
                detail: (obj["detail"] as? String) ?? "",
                expiresIn: (obj["expires_in"] as? Int) ?? 60
            ))
        case "consent_closed":
            return .closed(id: id, allowed: (obj["allowed"] as? Bool) ?? false)
        default:
            return nil
        }
    }
}
