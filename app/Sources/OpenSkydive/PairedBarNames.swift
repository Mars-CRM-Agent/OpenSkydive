// While the bar on screen was opened by a paired app (Mars), it names live video and realtime audio by what they do,
// never by a provider: no Gemini (or any other live service's name) in that bar's capsule, menus, tooltips and the
// service messages it shows (founder, 2026-12-24). A bar the user opened is unchanged, and so is Settings.
// Windows mirrors the same words (app-win PairedBarNames).
import Foundation

enum PairedBarNames {
    /// Set by PairedBar while a bar a paired app opened is on screen.
    nonisolated(unsafe) static var active = false

    /// The Agent menu's live video rows on such a bar: one is "Live video", several are numbered in the service's order.
    static func liveRow(_ index: Int, of count: Int) -> String {
        count == 1 ? String(ui: "Live video") : String(ui: "Live video \(index + 1)")
    }

    /// Text shown on such a bar with the live service's name replaced by the "Live video" word. A live service's own
    /// error starts with its id or name, as a status message or as a failed run's final text after "Error: "
    /// (src/agent/realtime.js "gemini-live: …", src/voice/live.js "Gemini Live: …"), and may quote the server's close
    /// reason, so there a bare Gemini or Google reads "Live video" too. Any other text, a run's answer included, only
    /// has the service's whole name or id replaced, so "Opened Google Chrome" stays.
    static func neutral(_ text: String) -> String {
        guard active else { return text }
        let word = String(ui: "Live video")
        for lead in ["", "Error: "] {
            for id in ["gemini-live:", "Gemini Live:"] where text.hasPrefix(lead + id) {
                let rest = ["Gemini", "Google"].reduce(String(text.dropFirst(lead.count + id.count))) { $0.replacingOccurrences(of: $1, with: word) }
                return lead + word + ":" + rest
            }
        }
        return ["Gemini Live", "gemini-live"].reduce(text) { $0.replacingOccurrences(of: $1, with: word) }
    }
}
