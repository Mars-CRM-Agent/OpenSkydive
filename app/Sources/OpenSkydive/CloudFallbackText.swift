// What the command bar says when a task had trouble (src/agent/fallback.js and receipts.js, issue #43). Founder
// 2026-12-21: a task that recovered (the cloud model took over, or a call was retried) never reads as failed; it says
// what happened, that it was recovered, and what the failed calls cost. A task that really could not finish says so
// and still says what it cost. Credits come only from the final event's `billing`, built from the server's receipts;
// without it nothing is said about credits. The service sends codes and numbers only.
import Foundation

enum CloudFallbackText {
    /// The answer with the sentences before it. `ok`: the run ended with an answer.
    static func wrap(_ answer: String, ok: Bool, fallback: [String: Any]?, billing: [String: Any]?) -> String {
        let f = fallback, reason = f?["reason"] as? String
        let from = f?["from"] as? String ?? String(ui: "The model")
        var said: [String] = []
        var detail = answer
        if ok {
            if let reason, let to = f?["to"] as? String {
                said.append(tookOver(reason, from: from, to: to))
                said.append(String(ui: "The call that failed used your own key or service, so no OpenSkydive credits were charged for it."))
            } else if let failed = count(billing, "failed"), failed > 0 {
                said.append(String(ui: "\(failed) call(s) failed along the way and were retried, and the task finished."))
            }
            if let b = billing { said += credits(b, before: false) }
        } else {
            if let reason { said.append(failedLine(reason, from: from)) } else { said.append(String(ui: "This task could not be finished.")) }
            if let gap = f?["gap"] as? String {
                said.append(gap == "no_plan"
                    ? String(ui: "Choose a plan under Settings › Account so the cloud model can finish such tasks, or fix the model under Settings › Model.")
                    : String(ui: "Sign in under Settings › Account so the cloud model can finish such tasks, or fix the model under Settings › Model."))
            }
            if reason != nil, f?["to"] == nil {
                said.append(String(ui: "The call that failed used your own key or service, so no OpenSkydive credits were charged for it."))
            }
            if let b = billing { said += credits(b, before: true) }
            let raw = answer.hasPrefix("Error: ") ? String(answer.dropFirst(7)) : answer
            detail = raw.isEmpty ? "" : String(ui: "Details: \(raw)")
        }
        guard !said.isEmpty else { return answer }
        let head = said.reduce("") { $0.isEmpty || $0.hasSuffix("。") ? $0 + $1 : "\($0) \($1)" } // no space after "。"
        return detail.isEmpty ? head : "\(head)\n\n\(detail)"
    }

    /// What the failed calls and the rest cost, from the server's receipts.
    static func credits(_ b: [String: Any], before: Bool) -> [String] {
        let failed = count(b, "failed") ?? 0
        let failedCredits = b["failed_credits"] as? Double ?? 0
        let charged = b["charged"] as? Double ?? 0
        var out: [String] = []
        if failed > 0 {
            out.append(failedCredits > 0
                ? String(ui: "\(number(failedCredits)) credits were charged for the calls that failed.")
                : String(ui: "No credits were charged for the \(failed) call(s) that failed."))
        }
        if charged > 0 {
            out.append(before ? String(ui: "The steps that worked used \(number(charged)) credits.")
                              : String(ui: "The cloud model used \(number(charged)) credits for this task."))
        } else if failed == 0, before {
            out.append(String(ui: "No credits were charged for this task."))
        }
        return out
    }

    private static func count(_ b: [String: Any]?, _ key: String) -> Int? { (b?[key] as? NSNumber)?.intValue }
    private static func number(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.2f", v) }

    static func tookOver(_ reason: String, from: String, to: String) -> String {
        switch reason {
        case "quota": return String(ui: "\(from) is out of quota or balance, so the cloud model \(to) took over this task.")
        case "key": return String(ui: "The key for \(from) is invalid or not allowed, so the cloud model \(to) took over this task.")
        case "busy": return String(ui: "\(from) kept saying it is busy (rate limited), so the cloud model \(to) took over this task.")
        case "network": return String(ui: "\(from) could not be reached (no network connection), so the cloud model \(to) took over this task.")
        default: return String(ui: "\(from) did not answer properly, so the cloud model \(to) took over this task.")
        }
    }

    static func failedLine(_ reason: String, from: String) -> String {
        switch reason {
        case "quota": return String(ui: "\(from) is out of quota or balance.")
        case "key": return String(ui: "The key for \(from) is invalid or not allowed.")
        case "busy": return String(ui: "\(from) kept saying it is busy (rate limited).")
        case "network": return String(ui: "\(from) could not be reached (no network connection).")
        default: return String(ui: "\(from) did not answer properly.")
        }
    }
}
