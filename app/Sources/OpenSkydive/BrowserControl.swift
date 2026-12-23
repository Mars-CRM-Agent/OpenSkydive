// Browser control, one switch per browser (issue #65; the service side is src/executor/browsers.js). Founder
// 2026-12-22: browsers are on by default; the user turns one off in Settings › Browsers, and back on there or from the
// command bar after a task was refused in it. Only this app writes the list of browsers turned off: config.json
// "browserControlOff": ["safari", …]. The service reads it before every input, so a change applies at once.
// Password managers and terminals have no switch.
import AppKit

enum BrowserControl {
    /// Display names of the service's browser ids, for the command bar's offer (the settings page gets them from GET /browsers).
    static let names: [String: String] = [
        "safari": "Safari", "chrome": "Google Chrome", "edge": "Microsoft Edge", "firefox": "Firefox", "arc": "Arc",
        "brave": "Brave", "opera": "Opera", "vivaldi": "Vivaldi", "chromium": "Chromium", "zen": "Zen",
    ]
    static let key = "browserControlOff"

    private static var url: URL { ConfigFile.defaultURL }

    private static func readRoot() -> [String: Any]? {
        guard let data = try? Data(contentsOf: url) else { return [:] } // no file yet: start one
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    /// The ids that are on, as the service reads them: every browser but those turned off.
    static func enabled() -> Set<String> {
        guard let root = readRoot() else { return [] } // unreadable: the service treats every browser as off
        return Set(names.keys).subtracting(root[key] as? [String] ?? [])
    }

    /// Turns `id` on or off in the config file, keeping every other key. Returns false when the file could not be written.
    @discardableResult
    static func set(_ id: String, on: Bool) -> Bool {
        guard var root = readRoot() else { return false } // an unreadable file is never overwritten
        var ids = (root[key] as? [String] ?? []).filter { $0 != id }
        if !on { ids.append(id) }
        if ids.isEmpty { root.removeValue(forKey: key) } else { root[key] = ids.sorted() }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try data.write(to: url, options: .atomic)
            return true
        } catch { return false }
    }

    /// Connected agents (MCP clients) may act in browsers: config.json "mcpBrowserControl" (src/executor/mcp-browser.js).
    static let mcpKey = "mcpBrowserControl"
    static func mcpAllowed() -> Bool { readRoot()?[mcpKey] as? Bool ?? false }

    /// Sets or clears the connected-agents grant, keeping every other key.
    @discardableResult
    static func setMcp(_ on: Bool) -> Bool {
        guard var root = readRoot() else { return false }
        if on { root[mcpKey] = true } else { root.removeValue(forKey: mcpKey) }
        do {
            let data = try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try data.write(to: url, options: .atomic)
            return true
        } catch { return false }
    }

    /// What turning a browser on allows, shown before it is turned on.
    static func risk(_ name: String) -> String {
        String(ui: "OpenSkydive will be able to click, type and scroll in every \(name) window and tab, including sites where you are signed in. A task could send messages, submit forms or buy something there. Password managers and terminals stay off. You can turn \(name) off again in Settings › Browsers at any time, and it applies at once.")
    }

    /// Asks the user to confirm, then turns `id` on. Returns true when it is on afterwards.
    @MainActor @discardableResult
    static func confirmAndEnable(_ id: String, name: String) -> Bool {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = String(ui: "Let OpenSkydive control \(name)?")
        alert.informativeText = risk(name)
        alert.addButton(withTitle: String(ui: "Turn On \(name)"))
        alert.addButton(withTitle: String(ui: "Cancel"))
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return false }
        return set(id, on: true)
    }
}
