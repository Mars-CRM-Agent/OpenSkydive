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

    /// A service message shown on such a bar, with the live service's name replaced by the "Live video" word.
    static func neutral(_ text: String) -> String {
        guard active, text.contains("Gemini Live") else { return text }
        return text.replacingOccurrences(of: "Gemini Live", with: String(ui: "Live video"))
    }
}
