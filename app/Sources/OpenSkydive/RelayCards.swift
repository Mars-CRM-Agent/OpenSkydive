// Settings > Model, below the model cards: "Relays and custom APIs", one card per provider a user added (a relay /
// 中转站, OpenAI or Anthropic format) with what it serves now, its key, Test, Use and Edit, in the spirit of
// CC Switch's provider list. Add opens RelaySheet; "Let an agent set it up" copies a prompt any connected agent
// follows with execute_action providers.set. Everything goes through the service (RelayClient), which applies a
// switch at once; config.json is then read again so the Provider section below shows the same state.
import SwiftUI

struct RelayCardsSection: View {
    @ObservedObject var config: ConfigFile
    @ObservedObject var supervisor: ServiceSupervisor
    @State private var list: RelayList?
    @State private var tests: [String: RelayTest] = [:]
    @State private var testing: Set<String> = []
    @State private var editing: RelayEdit?
    @State private var agentOpen = false
    @State private var failure: String?

    /// Presets and the built-in default have their own cards above.
    static let presetNames: Set<String> = [ProviderEntry.localDefault.name, ModelPreset.ollama.id, ModelPreset.openrouter.id]
    private var names: [String] { (list?.providers ?? []).map(\.name) }
    private var relays: [RelayProvider] { (list?.providers ?? []).filter { !Self.presetNames.contains($0.name) } }

    var body: some View {
        Section {
            if list == nil {
                Text("Start the OpenSkydive service to manage relays here.").foregroundStyle(.secondary).font(.callout)
            } else if relays.isEmpty {
                Text("No relay yet. Add one with its base URL, API key and model, or let an agent set it up.").foregroundStyle(.secondary).font(.callout)
            }
            HStack {
                Button { editing = RelayEdit(others: names) } label: { Label("Add a relay", systemImage: "plus") }.buttonStyle(.borderedProminent)
                Button { editing = RelayEdit.openai(others: names) } label: {
                    HStack(spacing: 5) {
                        BrandGlyph(name: "openai")
                        Text("Connect OpenAI")
                    }
                }
                Button { agentOpen.toggle() } label: { Label("Let an agent set it up", systemImage: "sparkles") }
                Spacer()
                if let failure { Text(verbatim: failure).font(.caption).foregroundStyle(.red) }
            }
            .disabled(list == nil)
            .sheet(item: $editing, onDismiss: refresh) { RelaySheet(edit: $0, base: supervisor.baseURL) }
            .task {
                if SettingsPane.initialSheet == "relay" { editing = RelayEdit(others: names) }
                else if SettingsPane.initialSheet == "openai" { editing = RelayEdit.openai(others: names) }
                await poll()
            }
            if agentOpen { agentPrompt }
        } header: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text("Relays and custom APIs").font(.title3.weight(.semibold)).foregroundStyle(.primary)
                    editionChip(.geek)
                }
                Text("Use a relay (中转站) or any OpenAI- or Anthropic-format API: its base URL, your key and a model. Switch between them here, or ask any connected agent to do it. A Geek edition feature: you deploy and connect it yourself.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .textCase(nil)
            .id("relays")
        } footer: {
            if let note = list?.planner_note { Text(verbatim: note).font(.caption).foregroundStyle(.orange) }
        }
        ForEach(relays) { card($0) }
    }

    private var agentPrompt: some View {
        let prompt = RelayClient.agentPrompt(port: supervisor.port)
        return VStack(alignment: .leading, spacing: 6) {
            Text("Paste this into Claude Code, Codex or any agent connected to OpenSkydive, with your relay's details in place of <BASE_URL>, <API_KEY> and <MODEL>. The agent adds the relay, tests it and switches to it.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            SnippetBox(text: prompt, maxHeight: 110)
            CopyButton(text: prompt, title: "Copy prompt")
        }
    }

    private func card(_ p: RelayProvider) -> some View {
        let serving = !p.in_use.isEmpty
        var chips = [AnyView]()
        if p.in_use.contains("vision") && p.in_use.contains("planner") { chips.append(cardChip("checkmark.circle.fill", Text("In use"), tint: .accentColor)) }
        else if p.in_use.contains("vision") { chips.append(cardChip("checkmark.circle.fill", Text("In use for clicks"), tint: .accentColor)) }
        else if p.in_use.contains("planner") { chips.append(cardChip("checkmark.circle.fill", Text("In use for planning"), tint: .accentColor)) }
        chips.append(cardChip("cloud", p.format == "anthropic" ? Text("Anthropic format") : Text("OpenAI format")))
        if let fb = p.fallbacks?.first { chips.append(cardChip("arrow.uturn.right", Text("Falls back to \(fb)"))) }
        chips.append(p.key == "none" ? cardChip("key", Text("No key"), tint: .orange) : cardChip("key.fill", Text("Key saved")))
        if let t = tests[p.name] { chips.append(testChip(t)) }
        let detail = [p.host, p.model].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return SettingsCard(icon: ModelBrandTile(brand: p.brand, name: p.name),
                            name: Text(verbatim: p.name), highlight: nil, detail: Text(verbatim: detail), chips: chips, selected: serving) {
            HStack(spacing: 6) {
                if testing.contains(p.name) { ProgressView().controlSize(.small) }
                Button("Test") { Task { await test(p) } }.disabled(testing.contains(p.name))
                Button("Edit") { editing = RelayEdit(p, others: names) }
                if !serving || p.in_use.count < 2 { Button("Use") { Task { await use(p) } }.buttonStyle(.borderedProminent) }
                Menu {
                    Button("Remove", role: .destructive) { Task { await remove(p) } }
                } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).fixedSize()
            }
        } extra: {
            if let t = tests[p.name], t.ok != true { RelayTestNote(test: t, model: p.model ?? "") }
        }
    }

    private func testChip(_ t: RelayTest) -> AnyView {
        if t.ok == true { return cardChip("bolt.fill", Text("Connected · \(t.ms ?? 0) ms"), tint: .green) }
        return cardChip("exclamationmark.triangle.fill", Text(t.status.map { "HTTP \($0)" } ?? String(ui: "Unreachable")), tint: .red)
    }

    private func refresh() { Task { await load() } }

    private func load() async {
        let fresh = await RelayClient.list(supervisor.baseURL)
        if fresh?.providers != list?.providers { config.reloadIfChangedOnDisk() }
        list = fresh
    }

    /// The list follows the service while the page is open, so a relay an agent adds appears without a reload.
    private func poll() async {
        while !Task.isCancelled {
            await load()
            try? await Task.sleep(for: .seconds(3))
        }
    }

    private func test(_ p: RelayProvider) async {
        testing.insert(p.name)
        tests[p.name] = await RelayClient.test(supervisor.baseURL, ["name": p.name]) ?? RelayTest(ok: false, status: nil, ms: nil, reply: nil,
            error: String(ui: "The OpenSkydive service did not answer."), hint: nil, models: nil, model_listed: nil)
        testing.remove(p.name)
    }

    private func use(_ p: RelayProvider) async {
        failure = (await RelayClient.use(supervisor.baseURL, p.name))?.error
        await load()
    }

    private func remove(_ p: RelayProvider) async {
        failure = (await RelayClient.remove(supervisor.baseURL, p.name))?.error
        ModelKeys.forget(p.name)
        tests[p.name] = nil
        await load()
    }
}

/// What a failed test says, and what to do about it.
struct RelayTestNote: View {
    let test: RelayTest
    let model: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            if let line = test.reason.flatMap(Self.line) {
                // What is wrong and what to do, in the app's language; the server's own reply stays as detail.
                Text(verbatim: line).foregroundStyle(.red)
                if let e = test.error { Text(verbatim: e).foregroundStyle(.secondary).lineLimit(2).textSelection(.enabled) }
            } else {
                if let e = test.error { Text(verbatim: e).foregroundStyle(.red).lineLimit(3) }
                if let h = test.hint { Text(verbatim: h).foregroundStyle(.secondary) }
            }
            if test.model_listed == false, let ids = test.models {
                Text("This relay does not list \(model). It lists: \(ids.prefix(12).joined(separator: ", "))").foregroundStyle(.orange)
            }
        }
        .font(.caption).fixedSize(horizontal: false, vertical: true)
    }

    /// src/provider-test.js `reason`, worded.
    private static func line(_ reason: String) -> String? {
        switch reason {
        case "key": return String(ui: "The API key was refused. Check the key, and that it may use this model.")
        case "model": return String(ui: "The server does not know this model name. Check the model name.")
        case "endpoint": return String(ui: "There is no model API at this address. Check the base URL (the OpenAI format usually ends in /v1).")
        case "quota": return String(ui: "The quota or balance is used up. Top up with the provider, or use another key.")
        case "busy": return String(ui: "The server is rate limiting. Wait a minute and test again.")
        case "timeout": return String(ui: "The server did not answer in time. Check the network or proxy, then test again.")
        case "local": return String(ui: "Nothing answers at this address on this computer. Start the model server first.")
        case "network": return String(ui: "Cannot reach the server. Check the base URL, the network or the proxy.")
        case "server": return String(ui: "The server had an error of its own. Try again later, or ask its operator.")
        case "refused": return String(ui: "The server refused the request. The reply below says why.")
        default: return nil
        }
    }
}

/// Official monochrome brand mark from app/Resources/Brands inside a crisp white rounded mini-tile
/// (matching BrandTile) so it stays sharp and legible in both light and dark modes without distortion.
private struct BrandGlyph: View {
    let name: String

    var body: some View {
        if let url = Bundle.main.url(forResource: name, withExtension: "png", subdirectory: "Brands"),
           let img = NSImage(contentsOf: url) {
            Image(nsImage: img).resizable().interpolation(.high).scaledToFit().padding(1.5)
                .frame(width: 15, height: 15)
                .background(RoundedRectangle(cornerRadius: 3.5, style: .continuous).fill(.white))
                .overlay(RoundedRectangle(cornerRadius: 3.5, style: .continuous).strokeBorder(Color.black.opacity(0.12), lineWidth: 0.5))
        }
    }
}

/// A relay card's tile: the model maker's mark when the service names one (src/model-brand.js) and the app ships
/// its file, else the two-letter tile. Both are 46 pt with the same corners, so the card does not move.
struct ModelBrandTile: View {
    var brand: String?
    var name: String

    var body: some View {
        if let brand, Bundle.main.url(forResource: brand, withExtension: "png", subdirectory: "Brands") != nil {
            BrandTile(brand: brand)
        } else {
            MonogramTile(letters: String(name.prefix(2)).uppercased(), colors: (.teal, .indigo))
        }
    }
}
