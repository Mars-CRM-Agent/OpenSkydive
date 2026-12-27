// The service's config file (OPENSKYDIVE_CONFIG, default ~/.config/openskydive/config.json), shared
// with the service and the agent loop. Edited as a JSON object so keys the app does not know
// (extraBody, chatgptApp, pollMs, …) survive a save. The service reads it at start-up.
import Foundation

struct ProviderEntry: Identifiable, Equatable {
    var raw: [String: Any]
    var id: String { name }
    var name: String { get { raw["name"] as? String ?? "" } set { raw["name"] = newValue } }
    var baseUrl: String { get { raw["baseUrl"] as? String ?? "" } set { raw["baseUrl"] = newValue } }
    var model: String { get { raw["model"] as? String ?? "" } set { raw["model"] = newValue } }
    var convention: String { get { raw["convention"] as? String ?? "norm1000" } set { raw["convention"] = newValue } }
    var stream: Bool { get { raw["stream"] as? Bool ?? true } set { raw["stream"] = newValue } }
    var apiKeyEnv: String {
        get { raw["apiKeyEnv"] as? String ?? "" }
        set { if newValue.isEmpty { raw.removeValue(forKey: "apiKeyEnv") } else { raw["apiKeyEnv"] = newValue } }
    }

    static func == (a: ProviderEntry, b: ProviderEntry) -> Bool {
        NSDictionary(dictionary: a.raw).isEqual(to: b.raw)
    }

    /// Same default as src/config.js DEFAULT_PROVIDER.
    static let localDefault = ProviderEntry(raw: [
        "name": "local-qwen4", "baseUrl": "http://127.0.0.1:8130/v1", "model": "qwen4", "convention": "norm1000",
        "stream": true, "extraBody": ["chat_template_kwargs": ["reasoning_effort": "off"]],
    ])
}

@MainActor
final class ConfigFile: ObservableObject {
    static let conventions = ["norm1000", "norm1000yx", "norm1", "pixels"]
    static let speeds = ["fast", "balanced", "thorough"]
    static let deciders = ["auto", "mcp", "local"]
    static let claudeModels = ["", "sonnet", "opus", "haiku"]

    @Published var providers: [ProviderEntry] = []
    @Published var active = ""
    @Published var decider = "auto"
    @Published var agentProvider = ""
    @Published var claudeModel = ""
    @Published var speed = "balanced"
    @Published var instructions = ""
    /// Settings > Model > Live video: agent.realtime with a realtime provider as agent.provider (LiveVideo.swift).
    @Published var liveOn = false
    /// The picked live video service: the provider's "realtime" value, gemini-live or doubao, or mars-live (LiveVideo.hosted).
    @Published var liveService = LiveVideo.gemini.kind
    /// The keyless service the Agent menu opened this page for (LiveVideo.apply).
    @Published var liveAskedKey: String?
    @Published var liveModel = LiveVideo.defaultModel
    /// Live video was on when the file was read: turning it off then clears agent.realtime (a hand-set one stays).
    var liveWasOn = false
    @Published private(set) var savedAt: Date?
    @Published private(set) var error: String?
    private var root: [String: Any] = [:]
    private var unreadable = false
    /// The edited fields as last read or written: Settings > Model compares against it to show unsaved changes
    /// and to save them when the page closes, so an edit is never dropped silently.
    private var stored: NSDictionary = [:]
    /// The file's modification date as last read or written: the service also writes it (a relay an agent added,
    /// src/providers.js), and such a change is read again instead of being overwritten by an older copy.
    private var diskStamp: Date?
    private var onDisk: Date? { (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date }

    let url: URL = ConfigFile.defaultURL

    nonisolated static var defaultURL: URL {
        if let p = ProcessInfo.processInfo.environment["OPENSKYDIVE_CONFIG"] { return URL(fileURLWithPath: p) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/openskydive/config.json")
    }

    init() { load() }

    func load() {
        error = nil
        unreadable = false
        if let data = try? Data(contentsOf: url) {
            guard let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
                error = "\(url.path) is not valid JSON; saving will not overwrite it."
                unreadable = true
                return
            }
            root = obj
        }
        diskStamp = onDisk
        let loaded = (root["providers"] as? [[String: Any]])?.map(ProviderEntry.init(raw:)) ?? []
        providers = loaded.isEmpty ? [.localDefault] : loaded
        let storedActive = root["provider"] as? String ?? ""
        active = providers.contains(where: { $0.name == storedActive }) ? storedActive : (providers.first?.name ?? "")
        let agent = root["agent"] as? [String: Any] ?? [:]
        decider = agent["decider"] as? String ?? "auto"
        agentProvider = agent["provider"] as? String ?? ""
        claudeModel = agent["claudeModel"] as? String ?? ""
        speed = agent["speed"] as? String ?? "balanced"
        instructions = agent["instructions"] as? String ?? ""
        LiveVideo.load(into: self, agent: agent)
        stored = snapshot()
    }

    /// True while a field differs from the file as last read or written.
    var hasUnsavedChanges: Bool { !unreadable && !snapshot().isEqual(stored) }

    private func snapshot() -> NSDictionary {
        ["providers": providers.map(\.raw), "active": active, "decider": decider, "agentProvider": agentProvider,
         "claudeModel": claudeModel, "speed": speed, "instructions": instructions, "liveOn": liveOn, "liveService": liveService, "liveModel": liveModel]
    }

    /// Reads the file again when another writer changed it and nothing here is unsaved.
    func reloadIfChangedOnDisk() {
        if onDisk != diskStamp && !hasUnsavedChanges { load() }
    }

    func save() {
        guard !unreadable else { return }
        if onDisk != diskStamp {
            // Changed by the service since it was read: with nothing edited here, take it as it is; otherwise
            // start from it so keys written there survive, and write this page's edits over it.
            if !hasUnsavedChanges { load(); return }
            if let data = try? Data(contentsOf: url), let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                root = obj
                // A provider added there meanwhile (by an agent) stays.
                let known = Set((stored["providers"] as? [[String: Any]] ?? []).compactMap { $0["name"] as? String } + providers.map(\.name))
                providers += ((obj["providers"] as? [[String: Any]]) ?? []).map(ProviderEntry.init(raw:)).filter { !known.contains($0.name) }
            }
        }
        if providers.isEmpty { providers = [.localDefault] }
        for i in providers.indices {
            let trimmed = providers[i].name.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                let wasActive = providers[i].name == active
                var fallback = "provider-\(i + 1)"
                while providers.contains(where: { $0.name == fallback }) { fallback += "-new" }
                providers[i].name = fallback
                if wasActive { active = fallback }
            } else if trimmed != providers[i].name {
                let old = providers[i].name
                providers[i].name = trimmed
                if active == old { active = trimmed }
                if agentProvider == old { agentProvider = trimmed }
            }
        }
        LiveVideo.apply(to: self)
        if !providers.contains(where: { $0.name == active }) { active = providers[0].name }
        if !agentProvider.isEmpty && !providers.contains(where: { $0.name == agentProvider }) { agentProvider = "" }
        root["providers"] = providers.map(\.raw)
        root["provider"] = active
        var agent = root["agent"] as? [String: Any] ?? [:]
        agent["decider"] = decider
        if agentProvider.isEmpty { agent.removeValue(forKey: "provider") } else { agent["provider"] = agentProvider }
        if claudeModel.isEmpty { agent.removeValue(forKey: "claudeModel") } else { agent["claudeModel"] = claudeModel }
        agent["speed"] = speed
        agent["instructions"] = instructions
        if liveOn { agent["realtime"] = true } else if liveWasOn { agent.removeValue(forKey: "realtime") }
        root["agent"] = agent
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try data.write(to: url, options: .atomic)
            savedAt = Date()
            error = nil
            stored = snapshot()
            diskStamp = onDisk
        } catch {
            self.error = String(ui: "Could not save: \(error.localizedDescription)")
        }
    }

    func addProvider() {
        var p = ProviderEntry(raw: ["name": "provider-\(providers.count + 1)", "baseUrl": "http://127.0.0.1:11434/v1",
                                    "model": "", "convention": "pixels", "stream": true])
        while providers.contains(where: { $0.name == p.name }) { p.name += "-new" }
        providers.append(p)
        active = p.name
    }

    func removeActive() {
        guard providers.count > 1 else { return }
        ModelKeys.forget(active)
        providers.removeAll { $0.name == active }
        active = providers[0].name
    }

    func renameActive(to newName: String) {
        guard let i = activeIndex else { return }
        let old = providers[i].name
        providers[i].name = newName
        ModelKeys.rename(from: old, to: newName)
        active = newName
        if agentProvider == old { agentProvider = newName }
    }

    var activeIndex: Int? { providers.firstIndex { $0.name == active } }
}
