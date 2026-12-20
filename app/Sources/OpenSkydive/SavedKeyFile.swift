// Keys an agent or a relay card saved through the service (src/provider-keys.js): provider-keys.json in the state
// folder, mode 0600. The app never reads a key from it; it only checks that one exists and drops one when a key
// pasted under Settings > Model > Provider replaces it, since the service prefers this file over the Keychain.
import Foundation

enum SavedKeyFile {
    static var url: URL {
        if let p = ProcessInfo.processInfo.environment["OPENSKYDIVE_KEYS_FILE"] { return URL(fileURLWithPath: p) }
        return StateDir.url.appendingPathComponent("provider-keys.json")
    }

    private static func read() -> [String: Any] {
        guard let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    static func has(_ provider: String) -> Bool { (read()[provider] as? String).map { !$0.isEmpty } ?? false }

    /// Moves or removes one entry (to nil), keeping the file's 0600 mode.
    static func move(_ provider: String, to newName: String? = nil) {
        var keys = read()
        guard let key = keys.removeValue(forKey: provider) else { return }
        if let newName, !newName.isEmpty { keys[newName] = key }
        guard let data = try? JSONSerialization.data(withJSONObject: keys, options: [.prettyPrinted, .sortedKeys]) else { return }
        let tmp = url.deletingLastPathComponent().appendingPathComponent(".provider-keys.\(UUID().uuidString).tmp")
        guard FileManager.default.createFile(atPath: tmp.path, contents: data, attributes: [.posixPermissions: 0o600]) else { return }
        _ = try? FileManager.default.replaceItemAt(url, withItemAt: tmp)
    }
}
