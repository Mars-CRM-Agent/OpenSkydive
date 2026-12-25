// Settings > Model, top: the ways to give OpenSkydive a model, as cards like the voice models. The hosted model
// (sign in, nothing to set up), local servers (Qwen4 on oMLX, measured; Qwen2.5-VL on Ollama) whose Set up opens
// ModelSetupSheet with the steps and a prompt an agent can follow, and OpenRouter with an inline key. Use adds
// the provider to config.json (docs/models.md presets), makes it active, saves and restarts the service.
// The Provider section below stays the place to edit any provider by hand.
import SwiftUI

struct ModelPreset: Identifiable {
    var id: String { entry.name }
    let entry: ProviderEntry
    let title: String
    let detail: String
    var badge: String? = nil
    var online = false
    var measured: String? = nil
    var brand: String? = nil

    static let qwen = ModelPreset(entry: .localDefault, title: String(ui: "Qwen4 on this Mac (oMLX)"),
                                  detail: String(ui: "**Runs on this Mac**: private, free and no quota. The model OpenSkydive is measured with."),
                                  badge: String(ui: "Most accurate clicks"), measured: String(ui: "20/20 clicks"))
    static let ollama = ModelPreset(entry: ProviderEntry(raw: ["name": "ollama", "baseUrl": "http://127.0.0.1:11434/v1", "model": "qwen2.5vl:7b",
                                                                "convention": "pixels", "stream": true]),
                                    title: String(ui: "Qwen2.5-VL 7B on Ollama"),
                                    detail: String(ui: "**Easiest local install**: one app and one download. Smaller, and not yet measured with OpenSkydive."))
    static let openrouter = ModelPreset(entry: ProviderEntry(raw: ["name": "openrouter", "baseUrl": "https://openrouter.ai/api/v1",
                                                                    "model": "qwen/qwen2.5-vl-72b-instruct", "apiKeyEnv": "OPENROUTER_API_KEY",
                                                                    "convention": "pixels", "stream": true]),
                                        title: "OpenRouter",
                                        detail: String(ui: "**Many models, one key**: Qwen2.5-VL 72B to start. Screenshots are sent to OpenRouter."), online: true)
}

struct ModelCardsSection: View {
    @ObservedObject var config: ConfigFile
    @ObservedObject var supervisor: ServiceSupervisor
    /// Stores pasted keys, saves config.json and restarts the service (ModelSettings).
    var apply: () -> Void
    @State private var setup: ModelPreset?
    @State private var up: [String: Bool] = [:]
    /// Where each local preset's server answered (8000 counts for oMLX only when it lists the preset's model).
    @State private var servers: [String: String] = [:]
    @State private var routerKey = ""
    @State private var routerOpen = false
    /// Set when Use turned the hosted model off for the agent, so the pane says why the pick now takes effect.
    @State private var hostedOffNote = false
    /// A hosted model is there (plan or free credits) but "Use the hosted model for the agent" is off: its card offers Use.
    @State private var hostedOff = false

    private var hostedInUse: Bool { supervisor.health?.models?.agent?.kind == "hosted" }

    var body: some View {
        Section {
            EmptyView()
        } header: {
            VStack(alignment: .leading, spacing: 4) {
                Text("Choose a model").font(.title3.weight(.semibold)).foregroundStyle(.primary)
                Text("The model sees the screen and finds what to click. Sign in for the hosted one, or run one on this Mac.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                if hostedOffNote {
                    Label("The hosted model is off for the agent, so tasks run on the model you chose. Choose the hosted model above to switch back.",
                          systemImage: "info.circle")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .textCase(nil)
        }
        hostedCard
        localCard(.qwen)
        localCard(.ollama)
        routerCard
            .sheet(item: $setup, onDismiss: probeAll) { p in
                ModelSetupSheet(preset: p) { use(p, at: $0) }
            }
            .task {
                probeAll()
                await readHosted()
                if let id = SettingsPane.initialSheet { setup = [ModelPreset.qwen, .ollama].first { $0.id == id } }
            }
    }

    private var hostedCard: some View {
        SettingsCard(icon: BrandTile(brand: "mars", symbol: "cloud.fill"), name: Text(verbatim: "Mars-2.0 Flare"), highlight: Text("Easiest"),
                     detail: Text("**Nothing to install**: sign in and tasks run on OpenSkydive's hosted model. New accounts get free credits for 30 days."),
                     chips: [hostedInUse ? cardChip("checkmark.circle.fill", Text("In use")) : nil, cardChip("cloud", Text("Online")),
                             cardChip("person.crop.circle", Text("Account")), editionChip(.convenient)].compactMap { $0 },
                     selected: hostedInUse) {
            if hostedOff && !hostedInUse { Button("Use") { setHosted(true) } }
            else if !hostedInUse { Button("Sign in…") { SettingsView.request(.account) } }
        } extra: { EmptyView() }
    }

    private func localCard(_ p: ModelPreset) -> some View {
        let inUse = config.active == p.id && !hostedInUse
        var chips = [AnyView]()
        if inUse { chips.append(cardChip("checkmark.circle.fill", Text("In use"))) }
        chips.append(editionChip(.geek))
        chips.append(cardChip("internaldrive", Text("Local")))
        if let m = p.measured { chips.append(cardChip("scope", Text(verbatim: m))) } else { chips.append(cardChip("questionmark.circle", Text("Untested"))) }
        switch up[p.id] {
        case true?: chips.append(cardChip("circle.fill", Text("Running"), tint: .green))
        case false?: chips.append(cardChip("circle", Text("Not running"), tint: .secondary))
        case nil: break
        }
        return SettingsCard(icon: BrandTile(symbol: "desktopcomputer"), name: Text(verbatim: p.title), highlight: p.badge.map { Text(verbatim: $0) },
                            detail: markdown(p.detail), chips: chips, selected: inUse) {
            if up[p.id] == true {
                if !inUse { Button("Use") { use(p, at: servers[p.id]) } }
            } else {
                Button { setup = p } label: { Label("Set up", systemImage: "wand.and.stars") }.buttonStyle(.borderedProminent)
            }
        } extra: { EmptyView() }
    }

    private var routerCard: some View {
        let p = ModelPreset.openrouter, inUse = config.active == p.id && !hostedInUse
        return SettingsCard(icon: BrandTile(symbol: "point.3.connected.trianglepath.dotted"), name: Text(verbatim: p.title), highlight: nil,
                            detail: markdown(p.detail),
                            chips: [inUse ? cardChip("checkmark.circle.fill", Text("In use")) : nil, cardChip("cloud", Text("Online")),
                                    cardChip("key", Text("API key")), cardChip("questionmark.circle", Text("Untested")), editionChip(.geek)].compactMap { $0 },
                            selected: inUse) {
            Button { routerOpen.toggle() } label: { Label(ModelKeys.has(p.id) ? "Settings" : "Set up", systemImage: "gearshape") }
        } extra: {
            if routerOpen {
                HStack {
                    SecureField("OpenRouter API key", text: $routerKey, prompt: Text(ModelKeys.has(p.id) ? "Saved in the Keychain · paste to replace" : "Paste a key"))
                    Button("Save and use") {
                        ModelKeys.save(routerKey, for: p.id)
                        routerKey = ""
                        routerOpen = false
                        use(p)
                    }
                    .disabled(routerKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !ModelKeys.has(p.id))
                }
                Text("Create a key at openrouter.ai/keys. It is kept in the Keychain, never in config.json.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    /// Adds the preset when config.json lacks a provider of that name, makes it the active one, saves and restarts.
    /// The hosted model plans over any saved pick while "Use the hosted model for the agent" is on (docs/account.md),
    /// so Use turns that off first: an explicit Use must take effect, not leave tasks on the hosted model (#45).
    /// A planner provider picked in the Agent section would win too (runs.js plannerName), so it follows the pick.
    private func use(_ p: ModelPreset, at base: String? = nil) {
        if !config.providers.contains(where: { $0.name == p.id }) { config.providers.append(p.entry) }
        // An address the user typed stays; only the shipped one follows the server that answered.
        if let base, let i = config.providers.firstIndex(where: { $0.name == p.id }), config.providers[i].baseUrl == p.entry.baseUrl {
            config.providers[i].baseUrl = base
        }
        config.active = p.id
        if !config.agentProvider.isEmpty { config.agentProvider = p.id }
        guard hostedInUse else { apply(); return }
        setHosted(false)
    }

    /// Turns "Use the hosted model for the agent" on or off (POST /account/hosted), then saves and restarts.
    private func setHosted(_ on: Bool) {
        Task {
            let s = try? await AccountClient(base: supervisor.baseURL).useHosted(on)
            hostedOffNote = !on && s?.useHosted == false
            if let s { hostedOff = Self.hostedAvailable(s) && !s.useHosted }
            apply()
        }
    }

    private func readHosted() async {
        guard let s = try? await AccountClient(base: supervisor.baseURL).status() else { return }
        hostedOff = Self.hostedAvailable(s) && !s.useHosted
    }

    /// A hosted model could plan: a plan's gateway while signed in, or free credits left signed out (docs/account.md).
    private static func hostedAvailable(_ s: AccountStatus) -> Bool {
        if s.signedIn { return s.hostedModel != nil }
        guard let c = s.freeCredits, let limit = c.limit else { return false }
        return limit - (c.used ?? 0) > 0
    }

    private func probeAll() {
        for p in [ModelPreset.qwen, .ollama] {
            let entry = config.providers.first { $0.name == p.id } ?? p.entry
            Task {
                let server = await LocalModelProbe.find(entry)
                let ok = server.map { $0.base == entry.baseUrl || $0.ids.contains(entry.model) } ?? false
                servers[p.id] = ok ? server?.base : nil
                up[p.id] = ok
            }
        }
    }

    private func markdown(_ s: String) -> Text { Text((try? AttributedString(markdown: s)) ?? AttributedString(s)) }
}
