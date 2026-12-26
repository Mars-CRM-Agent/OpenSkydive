// API keys pasted in Settings > Model, one per provider name, in the Keychain (the Windows app keeps them in
// Credential Manager); never in config.json. The service gets them when the app starts it, in the variable
// OPENSKYDIVE_KEY_<NAME> (src/config.js storedKeyVar), so a new key applies after the service restarts.
import Foundation
import Security
import SwiftUI

enum ModelKeys {
    static let service = "OpenSkydive model API key"

    /// src/config.js storedKeyVar: upper case, every character but A-Z and 0-9 as "_".
    static func envVar(_ provider: String) -> String {
        "OPENSKYDIVE_KEY_" + String(provider.uppercased().unicodeScalars.map { ("A"..."Z").contains($0) || ("0"..."9").contains($0) ? Character($0) : "_" })
    }

    private static func query(_ provider: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: provider]
    }

    static func read(_ provider: String) -> String? {
        guard !provider.isEmpty else { return nil }
        var q = query(provider)
        q[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// A key OpenSkydive will use: pasted here (Keychain) or saved through the service (SavedKeyFile).
    static func has(_ provider: String) -> Bool { read(provider) != nil || SavedKeyFile.has(provider) }

    static func save(_ key: String, for provider: String) {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !provider.isEmpty, !trimmed.isEmpty else { return }
        delete(provider)
        var add = query(provider)
        add[kSecValueData as String] = Data(trimmed.utf8)
        SecItemAdd(add as CFDictionary, nil)
        // The service prefers a key saved through it; a key pasted now is the newer one.
        SavedKeyFile.move(provider)
    }

    static func delete(_ provider: String) {
        guard !provider.isEmpty else { return }
        SecItemDelete(query(provider) as CFDictionary)
    }

    /// Removes the provider's key wherever it is kept (Remove under Provider, a removed provider).
    static func forget(_ provider: String) {
        delete(provider)
        SavedKeyFile.move(provider)
    }

    /// A renamed provider keeps its key.
    static func rename(from old: String, to new: String) {
        guard old != new, !new.isEmpty else { return }
        SavedKeyFile.move(old, to: new)
        guard let key = read(old) else { return }
        save(key, for: new)
        delete(old)
    }

    /// Adds OPENSKYDIVE_KEY_<NAME> for every provider in config.json that has a saved key, and for the live video
    /// services before config.json lists them: the Agent menu offers those, and marks one with no key (issue #246).
    static func add(to env: inout [String: String], config url: URL) {
        guard let data = try? Data(contentsOf: url),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        let providers = root["providers"] as? [[String: Any]] ?? []
        for name in providers.compactMap({ $0["name"] as? String }) + LiveVideo.services.map(\.providerName) {
            if let key = read(name) { env[envVar(name)] = key }
        }
    }
}

/// Settings > Model > Provider: a secure field for a new key; with one saved it says so (the key is never shown)
/// and offers Remove. The key goes to the Keychain on Save, before the config file is written.
struct ModelKeyField: View {
    let provider: String
    @Binding var pasted: String
    var label: LocalizedStringKey = "API key"
    @State private var saved = false

    var body: some View {
        HStack {
            SecureField(label, text: $pasted, prompt: saved ? Text("Saved · paste to replace") : Text("Paste a key"))
            if saved {
                Button("Remove") { ModelKeys.forget(provider); saved = false }
            }
        }
        .onAppear { saved = ModelKeys.has(provider) }
        .onChange(of: provider) { _, p in saved = ModelKeys.has(p); pasted = "" }
        // Save stores the key and clears the field: show that one is now saved.
        .onChange(of: pasted) { _, v in if v.isEmpty { saved = ModelKeys.has(provider) } }
    }
}
