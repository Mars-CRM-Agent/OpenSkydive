// Settings > Model > Live video: turns on a realtime planner that sees the app it works on as video, without
// editing config.json. Two services: Gemini Live (src/agent/realtime.js) and Doubao Seed-Realtime
// (src/agent/doubao.js). On means agent.realtime true, a provider whose "realtime" names the picked service
// with the picked model, and that provider as agent.provider, which the service prefers over a hosted model
// (src/agent/runs.js plannerName), so signed-in and signed-out users both run it on their own key. The key is
// pasted into the same Keychain field as any provider's (ModelKeys.swift), so it reaches the service as
// OPENSKYDIVE_KEY_<PROVIDER> when the app restarts it.
// Signed in with a plan that includes Mars-Live (account `live`), the service picker offers it first, as
// "Mars-Live 1.0 · Cloud": no key, no provider entry; on means agent.realtime true and agent.provider
// `hostedProvider`, which the service adds from the account (docs/account.md "Mars-Live").
import SwiftUI

enum LiveVideo {
    /// A realtime service: the provider's "realtime" value, the provider the app adds, its models (first = default).
    struct Service {
        let kind: String
        let providerName: String
        let models: [String]
    }

    /// Gemini Live models take video over bidiGenerateContent (listed 2026-12-18; the first is the one measured);
    /// Doubao Seed-Realtime 1.0 is session model 1.3.0.0 (measured 2026-12-20).
    static let gemini = Service(kind: "gemini-live", providerName: "gemini-live",
                                models: ["gemini-3.1-flash-live-preview", "gemini-4-live", "gemini-3.8-live"])
    static let doubao = Service(kind: "doubao", providerName: "doubao-live", models: ["1.3.0.0"])
    static let services = [gemini, doubao]
    static let defaultModel = gemini.models[0]
    /// The service's Mars-Live provider (src/account/index.js LIVE_PROVIDER) and the service picker's tag for it.
    static let hostedProvider = "openskydive-cloud-live"
    static let hosted = "mars-live"
    static let hostedFallbackName = "Mars-Live 1.0"
    /// The service the Agent menu sent the user here for, until the section takes it.
    @MainActor static var requested: String?
    static let requestedNote = Notification.Name("OpenSkydiveLiveVideoRequested")

    static func service(_ kind: String) -> Service { services.first { $0.kind == kind } ?? gemini }
    static func kind(of p: ProviderEntry) -> String? { (p.raw["realtime"] as? String).flatMap { k in services.contains { $0.kind == k } ? k : nil } }

    /// The provider of the picked service: the one with the service's own name, else any of that service.
    @MainActor static func provider(in config: ConfigFile) -> Int? {
        let s = service(config.liveService)
        return config.providers.firstIndex { $0.name == s.providerName && kind(of: $0) == s.kind }
            ?? config.providers.firstIndex { kind(of: $0) == s.kind }
    }

    @MainActor static func name(in config: ConfigFile) -> String {
        provider(in: config).map { config.providers[$0].name } ?? service(config.liveService).providerName
    }

    /// True when config.json has no realtime provider of its own.
    @MainActor static func noOwnProvider(_ config: ConfigFile) -> Bool { !config.providers.contains { kind(of: $0) != nil } }

    /// On when agent.realtime is set and agent.provider is Mars-Live or a realtime provider; that picks the service.
    @MainActor static func load(into config: ConfigFile, agent: [String: Any]) {
        let realtime = agent["realtime"] as? Bool == true
        let planner = config.providers.firstIndex { $0.name == config.agentProvider && kind(of: $0) != nil }
        if realtime && config.agentProvider == hostedProvider {
            config.liveService = hosted
            config.liveOn = true
        } else {
            config.liveService = planner.flatMap { kind(of: config.providers[$0]) } ?? config.providers.compactMap(kind(of:)).first ?? gemini.kind
            config.liveOn = realtime && planner != nil
        }
        config.liveWasOn = config.liveOn
        let models = service(config.liveService).models
        if let i = provider(in: config), models.contains(config.providers[i].model) { config.liveModel = config.providers[i].model } else { config.liveModel = models[0] }
    }

    /// Picking a service keeps the model when that service has it, else takes the service's default.
    @MainActor static func pick(_ kind: String, in config: ConfigFile) {
        config.liveService = kind
        if kind == hosted { return }
        let models = service(kind).models
        if !models.contains(config.liveModel) { config.liveModel = models[0] }
    }

    /// Before a save: on makes Mars-Live the planner, or adds or updates the provider of the picked service and
    /// makes it the planner; off hands the planner back when it was Mars-Live or a realtime provider.
    @MainActor static func apply(to config: ConfigFile) {
        // Sent here from the menu and still no key: keep what runs now rather than switch to a service that cannot.
        if config.liveOn, config.liveService == config.liveAskedKey, !hasKey(config) { return }
        if config.liveOn && config.liveService == hosted {
            config.agentProvider = hostedProvider
        } else if config.liveOn {
            let s = service(config.liveService)
            if let i = provider(in: config) {
                config.providers[i].model = config.liveModel
            } else {
                config.providers.append(ProviderEntry(raw: ["name": s.providerName, "realtime": s.kind, "model": config.liveModel,
                                                            "convention": "norm1000", "stream": true]))
            }
            config.agentProvider = name(in: config)
        } else if config.liveWasOn, config.providers.contains(where: { $0.name == config.agentProvider && kind(of: $0) != nil }) {
            config.agentProvider = ""
        } else if config.liveWasOn, config.agentProvider == hostedProvider {
            config.agentProvider = ""
        }
        config.liveWasOn = config.liveOn
    }

    /// A key the service can use: pasted (Keychain), or named by the provider's apiKeyEnv / apiKeyCommand.
    @MainActor static func hasKey(_ config: ConfigFile) -> Bool {
        if ModelKeys.has(name(in: config)) { return true }
        guard let i = provider(in: config) else { return false }
        let raw = config.providers[i].raw
        return !(raw["apiKeyEnv"] as? String ?? "").isEmpty || raw["apiKeyCommand"] != nil || raw["apiKey"] != nil
    }
}

/// The Live video section of Settings > Model.
struct LiveVideoSection: View {
    @ObservedObject var config: ConfigFile
    @Binding var pastedKey: String
    /// The account's Mars-Live model name; nil signed out or without a plan that includes it.
    var hostedModel: String?

    static let anchor = "live-video"

    private var hostedPicked: Bool { config.liveService == LiveVideo.hosted }
    private var isDoubao: Bool { config.liveService == LiveVideo.doubao.kind }

    var body: some View {
        Section {
            Toggle("Turn on live video", isOn: Binding(
                get: { config.liveOn },
                set: { on in
                    config.liveOn = on
                    // Live video is the built-in planner: an "MCP agent only" decider would never run it.
                    if on && config.decider == "mcp" { config.decider = "local" }
                }
            ))
            .id(Self.anchor)
            Picker("Service", selection: Binding(get: { config.liveService }, set: { LiveVideo.pick($0, in: config); pastedKey = "" })) {
                if hostedModel != nil || hostedPicked {
                    Text(verbatim: "\(hostedModel ?? LiveVideo.hostedFallbackName) · \(String(ui: "Cloud"))").tag(LiveVideo.hosted)
                }
                Text(verbatim: "Gemini Live").tag(LiveVideo.gemini.kind)
                Text("Doubao Seed-Realtime (Volcengine)").tag(LiveVideo.doubao.kind)
            }
            if hostedPicked {
                if hostedModel == nil {
                    Text("Sign in with a plan that includes Mars-Live to use it.").font(.caption).foregroundStyle(.red)
                }
            } else {
                if isDoubao {
                    ModelKeyField(provider: LiveVideo.name(in: config), pasted: $pastedKey, label: "Doubao speech API key").id(LiveVideo.name(in: config))
                } else {
                    ModelKeyField(provider: LiveVideo.name(in: config), pasted: $pastedKey, label: "Gemini API key").id(LiveVideo.name(in: config))
                }
                Picker("Live model", selection: $config.liveModel) {
                    ForEach(LiveVideo.service(config.liveService).models, id: \.self) { Text(verbatim: $0).tag($0) }
                }
                if (config.liveOn || config.liveAskedKey == config.liveService) && pastedKey.isEmpty && !LiveVideo.hasKey(config) {
                    Group {
                        if isDoubao { Text("Paste a Doubao speech API key to use live video.") } else { Text("Paste a Gemini API key to use live video.") }
                    }
                    .font(.caption).foregroundStyle(.red)
                }
            }
        } header: {
            Text("Live video")
        } footer: {
            Group {
                if hostedPicked {
                    Text("The built-in agent plans with Mars-Live 1.0 and sees the window it works on as video, at most 1 frame per second. It uses your plan's credits; no API key is needed. Use Save and restart service to apply.")
                } else if isDoubao {
                    Text("The built-in agent plans with Doubao Seed-Realtime and sees the window it works on as video, at most 2 frames per second. Volcengine bills vision and voice minutes to your key, signed in or not; its project needs Real-time audio and video calls turned on in the Doubao speech console. Use Save and restart service to apply.")
                } else {
                    Text("The built-in agent plans with Gemini Live and sees the window it works on as video, at most 1 frame per second. Google bills every frame to your key, signed in or not. Use Save and restart service to apply.")
                }
            }
            .font(.caption).foregroundStyle(.secondary)
        }
        .onAppear {
            // Signed in with Mars-Live and no own realtime provider yet: the picker starts on Mars-Live.
            if hostedModel != nil, !config.liveOn, LiveVideo.noOwnProvider(config) { config.liveService = LiveVideo.hosted }
        }
    }
}
