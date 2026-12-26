// What the command bar says when a task had trouble (src/agent/fallback.js, failure.js and receipts.js, issue #43).
// Founder 2026-12-21: say exactly what went wrong and what to do next; a cause that can be named is told, not handed
// to the cloud model, and nothing is charged while a task recovers. A task the cloud model finished (only for a cause
// that cannot be named) says so and what its part cost. Credits come only from the final event's `billing`, built
// from the server's receipts; without it nothing is said about credits. The service sends codes and numbers only.
// app-win/src/OpenSkydive.Win/CommandBar/CloudFallbackText.cs is the Windows twin.
import Foundation

enum CloudFallbackText {
    /// The answer with the sentences before it. `ok`: the run ended with an answer.
    static func wrap(_ answer: String, ok: Bool, fallback: [String: Any]?, billing: [String: Any]?) -> String {
        let f = fallback, reason = f?["reason"] as? String
        let from = f?["from"] as? String ?? String(ui: "The model")
        let hosted = f?["hosted"] as? Bool ?? false
        let live = f?["live"] as? Bool ?? false // the user's own live video service (issue #246)
        var said: [String] = []
        var detail = answer
        if ok {
            if reason != nil, let to = f?["to"] as? String {
                said.append(String(ui: "\(from) returned an error without saying why, so the cloud model \(to) finished this task."))
                if (count(billing, "waived") ?? 0) > 0 { said.append(String(ui: "No credits were charged for the cloud model's part.")) }
            } else if let failed = count(billing, "failed"), failed > 0 {
                said.append(String(ui: "\(failed) call(s) failed along the way and were retried, and the task finished."))
            }
            if let b = billing { said += credits(b, before: false) }
        } else {
            // An unfinished task is refunded (src/agent/refund.js): the number is the server's answer.
            let refunded = billing?["refunded"] as? Double ?? 0
            if let reason {
                said.append(failedLine(reason, from: from))
                if refunded > 0 { said.append(String(ui: "\(number(refunded)) credits were refunded.")) }
                said.append(nextStep(reason, hosted: hosted, live: live))
                if !hosted { said.append(String(ui: "The call that failed used your own key or service, so no OpenSkydive credits were charged for it.")) }
            } else if refunded > 0 {
                said.append(String(ui: "This task could not be finished, and \(number(refunded)) credits were refunded."))
            } else {
                said.append(String(ui: "This task could not be finished."))
            }
            if let b = billing { said += credits(b, before: true) }
            let raw = answer.hasPrefix("Error: ") ? String(answer.dropFirst(7)) : answer
            detail = raw.isEmpty ? "" : String(ui: "Details: \(raw)")
        }
        guard !said.isEmpty else { return answer }
        let head = said.reduce("") { $0.isEmpty || $0.hasSuffix("。") ? $0 + $1 : "\($0) \($1)" } // no space after "。"
        return detail.isEmpty ? head : "\(head)\n\(detail)" // one line break: a blank line left a wide gap in the card (founder 2026-12-21)
    }

    /// What the failed calls and the rest cost, from the server's receipts.
    static func credits(_ b: [String: Any], before: Bool) -> [String] {
        let failed = count(b, "failed") ?? 0
        let failedCredits = b["failed_credits"] as? Double ?? 0
        let charged = b["charged"] as? Double ?? 0
        let refunded = b["refunded"] as? Double ?? 0
        var out: [String] = []
        if failed > 0 {
            out.append(failedCredits > 0
                ? String(ui: "\(number(failedCredits)) credits were charged for the calls that failed.")
                : String(ui: "No credits were charged for the \(failed) call(s) that failed."))
        }
        let refund = b["refund"] as? String
        if charged > 0 {
            out.append(before ? String(ui: "The steps that worked used \(number(charged)) credits.")
                              : String(ui: "The cloud model used \(number(charged)) credits for this task."))
        } else if failed == 0, before, refunded == 0, refund != "sign_in" {
            out.append(String(ui: "No credits were charged for this task."))
        }
        switch refund {
        case "cap": out.append(String(ui: "Today's refund limit is reached, so these credits stay charged."))
        case "unavailable": out.append(String(ui: "The refund could not be made right now."))
        case "sign_in": out.append(String(ui: "Sign in to get credits refunded for unfinished tasks — new accounts also get a 30-day free trial with 2,000 credits."))
        default: break
        }
        return out
    }

    private static func count(_ b: [String: Any]?, _ key: String) -> Int? { (b?[key] as? NSNumber)?.intValue }
    /// Credits as the server keeps them (3 decimals), without trailing zeros: 3.125, 9.07, 2.
    private static func number(_ v: Double) -> String {
        String(format: "%.3f", v).replacingOccurrences(of: #"\.?0+$"#, with: "", options: .regularExpression)
    }

    /// What went wrong, in one sentence (failure.js reason codes).
    static func failedLine(_ reason: String, from: String) -> String {
        switch reason {
        case "quota": return String(ui: "\(from) is out of quota or balance.")
        case "credits": return String(ui: "This month's OpenSkydive credits are used up.")
        case "plan": return String(ui: "The cloud model needs an OpenSkydive plan.")
        case "key": return String(ui: "The key for \(from) is invalid or not allowed.")
        case "model": return String(ui: "The service does not know the model name \(from).")
        case "busy": return String(ui: "\(from) kept saying it is busy (rate limited).")
        case "timeout": return String(ui: "\(from) did not answer in time (timed out).")
        case "local": return String(ui: "The local model server for \(from) is not running.")
        case "network": return String(ui: "\(from) could not be reached (no network connection).")
        default: return String(ui: "\(from) returned an error without saying why.")
        }
    }

    /// What the user can do next. A hosted model's own trouble (busy, timeout, network, error) only waits. A key failure
    /// of the user's own live video service also names the way back: Live video off in the Agent menu (issue #246).
    static func nextStep(_ reason: String, hosted: Bool, live: Bool = false) -> String {
        if reason == "key", live, !hosted {
            return String(ui: "Paste a valid key under Settings › Model, or set Live video to Off in the command bar's Agent menu.")
        }
        switch reason {
        case "quota": return String(ui: "Top up with that provider, or pick another model under Settings › Model.")
        case "credits": return String(ui: "Choose a bigger plan under Settings › Account, or use your own model under Settings › Model.")
        case "plan": return String(ui: "Choose a plan under Settings › Account, or use your own model under Settings › Model.")
        case "key": return hosted ? String(ui: "Sign in again under Settings › Account.") : String(ui: "Paste a valid key under Settings › Model.")
        case "model": return String(ui: "Check the model name under Settings › Model.")
        case "local": return String(ui: "Start the local model server (such as Ollama or LM Studio), then try again.")
        default: break
        }
        if hosted { return String(ui: "Try again in a moment.") }
        switch reason {
        case "busy": return String(ui: "Wait a minute and try again, or pick another model under Settings › Model.")
        case "timeout": return String(ui: "Check that the service is up and try again, or pick another model under Settings › Model.")
        case "network": return String(ui: "Check the network and the address under Settings › Model, then try again.")
        default: return String(ui: "Try again in a moment, or pick another model under Settings › Model.")
        }
    }
}
