// The sentence the command bar shows when the picked planner failed during a task (src/agent/fallback.js, issue
// #43): why it failed (quota, key, busy, network, error) and either that the cloud model took the task over, or,
// with no cloud model (gap signed_out or no_plan), what the user can do next. The service sends codes only.
import Foundation

enum CloudFallbackText {
    /// The answer with the sentence before it; the answer unchanged when the run did not fail over.
    static func wrap(_ answer: String, _ fallback: [String: Any]?) -> String {
        guard let f = fallback, let reason = f["reason"] as? String else { return answer }
        let from = f["from"] as? String ?? String(ui: "The model")
        if let to = f["to"] as? String {
            let said = tookOver(reason, from: from, to: to)
            return answer.isEmpty ? said : "\(said)\n\n\(answer)"
        }
        let next = (f["gap"] as? String) == "no_plan"
            ? String(ui: "Choose a plan under Settings › Account so the cloud model can finish such tasks, or fix the model under Settings › Model.")
            : String(ui: "Sign in under Settings › Account so the cloud model can finish such tasks, or fix the model under Settings › Model.")
        return "\(failed(reason, from: from)) \(next)\n\n\(answer)"
    }

    static func tookOver(_ reason: String, from: String, to: String) -> String {
        switch reason {
        case "quota": return String(ui: "\(from) is out of quota or balance, so the cloud model \(to) took over this task.")
        case "key": return String(ui: "The key for \(from) is invalid or not allowed, so the cloud model \(to) took over this task.")
        case "busy": return String(ui: "\(from) kept saying it is busy (rate limited), so the cloud model \(to) took over this task.")
        case "network": return String(ui: "\(from) could not be reached (network error), so the cloud model \(to) took over this task.")
        default: return String(ui: "\(from) returned an error, so the cloud model \(to) took over this task.")
        }
    }

    static func failed(_ reason: String, from: String) -> String {
        switch reason {
        case "quota": return String(ui: "\(from) is out of quota or balance.")
        case "key": return String(ui: "The key for \(from) is invalid or not allowed.")
        case "busy": return String(ui: "\(from) kept saying it is busy (rate limited).")
        case "network": return String(ui: "\(from) could not be reached (network error).")
        default: return String(ui: "\(from) returned an error.")
        }
    }
}
