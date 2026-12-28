// Shared HTTP/SSE client for payment/action consent (docs/payment-consent.md) and high-risk app
// authorization prompts + permanent grant management (src/consent/routes.js). Every request carries
// X-OpenSkydive-Consent-Key from consent-key.json in the state directory so only OpenSkydive can answer.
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
    case asked(PaymentConsent)
    case askedHighRisk(HighRiskConsent)
    /// `allowed` false: declined, timed out, stopped, or the app was gone.
    case closed(id: String, allowed: Bool)
    /// `buttons`: spoken answers are off for this question; only Agree and Decline answer it.
    case note(id: String, note: String)
    /// After a spoken yes to a payment: say the amount or click Pay (src/consent/step.js).
    case step(id: String, AmountStep)
}

struct ConsentClient {
    let base: URL

    /// Written by the service on its first start (src/consent/key.js).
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

    /// Payment/action consent answer: `reason` is "stopped" or "closed" when cancelled.
    func answer(_ id: String, allow: Bool, reason: String? = nil) async {
        var body: [String: Any] = ["consent_id": id, "allow": allow]
        if let reason { body["reason"] = reason }
        await post("ui/consent", body)
    }

    /// High-risk app consent answer: "once", "always", or "deny".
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

    /// The question in the account's online voice, PCM16 mono; nil when there is none (then the bar stays silent).
    func speech(_ id: String) async -> (pcm: Data, rate: Double)? {
        guard let json = await post("ui/consent/speak", ["consent_id": id], timeout: 20),
              let audio = (json["audio"] as? String).flatMap({ Data(base64Encoded: $0) }), !audio.isEmpty else { return nil }
        return (audio, (json["rate"] as? Double) ?? 24000)
    }

    /// The question has been played, or there is no voice: words said from now on can answer it.
    func asked(_ id: String) async { await post("ui/consent/asked", ["consent_id": id]) }

    /// Words the user said; the service decides whether they are a plain yes or no, and from `sounds` (SpokenSounds)
    /// whether anything else was said right before. `wordsAgo`: since the first words of a voice-mode take.
    func heard(_ id: String, _ text: String, startedAgo: TimeInterval?, wordsAgo: TimeInterval?, sounds: [[Int]]) async {
        var body: [String: Any] = ["consent_id": id, "text": text, "sounds": sounds]
        if let startedAgo { body["started_ms_ago"] = Int(startedAgo * 1000) }
        if let wordsAgo { body["words_ms_ago"] = Int(wordsAgo * 1000) }
        await post("ui/consent/heard", body)
    }

    /// Follows the stream for as long as the task lives; it is open whenever the service is up.
    func events() -> AsyncStream<ConsentEvent> {
        AsyncStream { continuation in
            let task = Task {
                while !Task.isCancelled {
                    if let req = request("ui/consent/stream", timeout: 3600),
                       let (bytes, resp) = try? await URLSession.shared.bytes(for: req),
                       (resp as? HTTPURLResponse)?.statusCode == 200 {
                        do {
                            for try await line in bytes.lines where line.hasPrefix("data:") {
                                if let e = Self.decode(line.dropFirst(5).trimmingCharacters(in: .whitespaces)) {
                                    continuation.yield(e)
                                }
                            }
                        } catch {}
                        continuation.yield(.closed(id: "", allowed: false))
                    }
                    try? await Task.sleep(for: .seconds(1))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    static func decode(_ payload: String) -> ConsentEvent? {
        guard let o = (try? JSONSerialization.jsonObject(with: Data(payload.utf8))) as? [String: Any],
              let id = o["consent_id"] as? String else { return nil }
        switch o["type"] as? String {
        case "consent":
            if (o["kind"] as? String) == "high_risk_app" {
                return .askedHighRisk(HighRiskConsent(
                    id: id,
                    runID: o["run_id"] as? String,
                    appID: (o["app_id"] as? String) ?? "",
                    appName: (o["app_name"] as? String) ?? "",
                    riskKind: (o["risk_kind"] as? String) ?? "sensitive",
                    text: (o["text"] as? String) ?? "",
                    detail: (o["detail"] as? String) ?? "",
                    expiresIn: (o["expires_in"] as? Int) ?? 60
                ))
            }
            return .asked(PaymentConsent(id: id, runID: o["run_id"] as? String, text: o["text"] as? String ?? "",
                                         buttonsOnly: (o["voice"] as? Bool) == false))
        case "consent_note":
            return .note(id: id, note: o["note"] as? String ?? "")
        case "consent_closed":
            return .closed(id: id, allowed: o["allowed"] as? Bool ?? false)
        case "consent_step":
            let left = (o["expires_in"] as? Double) ?? 10
            return .step(id: id, AmountStep(amount: o["amount_text"] as? String, voice: o["voice"] as? Bool ?? false,
                                            until: Date().addingTimeInterval(left), retry: o["retry"] as? String))
        default:
            return nil
        }
    }
}
