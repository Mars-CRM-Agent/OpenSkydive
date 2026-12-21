// Spoken feedback events from GET /events (src/agent/narrate.js). The service says what to speak as a run starts,
// is corrected or moves on; for the result, a final event is followed here by a "final" speak event: the result
// card's own sentences about recovery and credits (CloudFallbackText, the same words the card shows) and then the
// answer the service cut for speech (`spoken`), so voice and card never disagree on what a task cost.
import Foundation

extension AgentClient {
    static func decodeAll(_ payload: String) -> [AgentEvent] {
        guard let event = decode(payload) ?? decodeSpeak(payload) else { return [] }
        guard case .final(let run, let ok, let text, let code) = event,
              let data = payload.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [event] }
        let said = AppLanguage.answering(o["lang"] as? String) { spokenResult(o, ok: ok, card: text, code: code) }
        return [event, .speak(runID: run, kind: "final", text: said)]
    }

    private static func decodeSpeak(_ payload: String) -> AgentEvent? {
        guard let data = payload.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              o["type"] as? String == "speak", let text = o["text"] as? String else { return nil }
        return .speak(runID: o["run_id"] as? String, kind: o["kind"] as? String ?? "progress", text: text)
    }

    /// What is said when a run ends: a code's own sentence as the card shows it, else the card's head (recovery and
    /// credits) and the answer cut for speech.
    static func spokenResult(_ o: [String: Any], ok: Bool, card: String, code: String?) -> String {
        if ["no_model", "no_plan", "no_agent", "free_used"].contains(code ?? "") { return card }
        let head = CloudFallbackText.wrap("", ok: ok, fallback: o["fallback"] as? [String: Any], billing: o["billing"] as? [String: Any])
        let answer = (o["spoken"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let said = [head, answer].filter { !$0.isEmpty }.joined(separator: " ")
        if !said.isEmpty { return said }
        return o["state"] as? String == "stopped" ? String(ui: "Stopped") : ok ? String(ui: "Done") : String(ui: "Failed")
    }
}
