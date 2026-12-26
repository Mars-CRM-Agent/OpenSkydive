// Display labels for the command bar's activity line: a friendly agent name from an MCP client id, and a
// short phrase for one executor step.
import AppKit

extension HUDModel {
    static func displayAgent(_ raw: String?) -> String {
        let s = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty || s == "unknown" { return "MCP Agent" }
        let base = s.split(separator: "/", maxSplits: 1).first.map(String.init)?.lowercased() ?? s.lowercased()
        switch base {
        case "claude-code", "claude-code-channel", "claude": return "Claude Code"
        case "codex", "codex-cli", "openai-codex": return "Codex"
        case "grok", "grok-cli": return "Grok"
        case "grok-bot": return "Grok Bot"
        case "workbuddy", "work-buddy": return "WorkBuddy"
        case "doubao", "doubao-work": return "Doubao"
        case "dsh", "dsh-mcp-client", "deepseek-harness": return "DeepSeek"
        case "opencode", "opencode-cli": return "OpenCode"
        case "omp", "omp-coding-agent", "oh-my-pi": return "Oh My Pi"
        case "openclaw", "openclaw-bundle-mcp", "openclaw-mcp": return "OpenClaw"
        case "hermes", "hermes-agent": return "Hermes"
        case "cindy", "cindy-desktop": return "Cindy"
        case "antigravity", "agy": return "Antigravity"
        default: return s
        }
    }

    /// "Click in TextEdit", or the step's own label when it says more than an element index.
    static func describe(action: String?, app: String?, label: String?) -> String {
        let verb = localizedLookup((action ?? "step").replacingOccurrences(of: "_", with: " ").capitalized)
        let shown = label.flatMap { $0.isEmpty || $0.hasPrefix("element ") ? nil : $0 }
        switch (shown, app.map(appName)) {
        case (nil, nil): return verb
        case (nil, let app?): return tight(String(ui: "\(verb) in \(mark)"), app)
        case (let label?, nil) where action == "type": return String(ui: "Typing “\(label)”")
        case (let label?, let app?) where action == "type": return tight(String(ui: "Typing “\(label)” in \(mark)"), app)
        case (let label?, nil): return String(ui: "\(verb) “\(label)”")
        case (let label?, let app?): return tight(String(ui: "\(verb) “\(label)” in \(mark)"), app)
        }
    }

    /// The Chinese step strings put a space on each side of the app name, which suits "在 Word 中" but not "在 备忘录 中".
    /// A space beside the app name goes when the name and the character beyond it are both Chinese (or Japanese);
    /// the quoted text the user typed is never touched.
    private static let mark = "\u{1}"
    static func tight(_ marked: String, _ app: String) -> String {
        guard let m = marked.range(of: mark) else { return marked }
        let wide = { (c: Character?) in c?.unicodeScalars.first.map { (0x2E80...0x9FFF).contains($0.value) || (0xF900...0xFAFF).contains($0.value) } ?? false }
        let head = String(marked[..<m.lowerBound]), tail = String(marked[m.upperBound...])
        var h = head, t = tail
        if h.last == " ", wide(app.first), wide(h.dropLast().last) { h.removeLast() }
        if t.first == " ", wide(app.last), wide(t.dropFirst().first) { t.removeFirst() }
        return h + app + t
    }

    private static var appNames: [String: String] = [:]

    /// "com.apple.calculator" -> "Calculator" (the installed app's display name); a plain name stays.
    static func appName(_ app: String) -> String {
        guard app.contains("."), !app.contains(" ") else { return app }
        if let known = appNames[app] { return known }
        let name = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app).map {
            FileManager.default.displayName(atPath: $0.path).replacingOccurrences(of: ".app", with: "")
        } ?? app
        appNames[app] = name
        return name
    }
}
