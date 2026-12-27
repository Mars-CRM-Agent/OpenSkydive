// Model settings: model cards to pick or set up (ModelCardsSection), relays and custom APIs (RelayCardsSection),
// the vision/agent provider (written to config.json), speed, custom instructions and resetting the agent's memory.
import SwiftUI

struct ModelSettings: View {
    @ObservedObject var config: ConfigFile
    @ObservedObject var supervisor: ServiceSupervisor
    @ObservedObject var account: AccountModel
    @State private var memoryNote = ""
    @State private var pastedKey = ""
    @State private var liveKey = ""

    var body: some View {
        ScrollViewReader { proxy in
            page
                .onAppear { showAskedService(proxy) }
                .onReceive(NotificationCenter.default.publisher(for: LiveVideo.requestedNote)) { _ in showAskedService(proxy) }
        }
    }

    /// The Agent menu sent the user here for a live service with no key: pick it and bring its rows into view.
    private func showAskedService(_ proxy: ScrollViewProxy) {
        guard let service = LiveVideo.requested else { return }
        LiveVideo.requested = nil
        config.liveAskedKey = service
        LiveVideo.pick(service, in: config)
        liveKey = ""
        // After the form has laid out.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { proxy.scrollTo(LiveVideoSection.anchor, anchor: .top) }
    }

    private var page: some View {
        SettingsPage(pane: .model) {
            ModelCardsSection(config: config, supervisor: supervisor) {
                storeKey()
                config.save()
                supervisor.restartOwnedService()
            }
            RelayCardsSection(config: config, supervisor: supervisor)
            Section("Provider") {
                Picker("Active provider", selection: $config.active) {
                    ForEach(config.providers) { Text($0.name).tag($0.name) }
                }
                if let i = config.activeIndex {
                    TextField("Name", text: Binding(
                        get: { config.providers[i].name },
                        set: { config.renameActive(to: $0) }
                    ))
                    TextField("Base URL", text: $config.providers[i].baseUrl)
                    TextField("Model", text: $config.providers[i].model)
                    Picker("Coordinates", selection: $config.providers[i].convention) {
                        ForEach(ConfigFile.conventions, id: \.self) { Text($0).tag($0) }
                    }
                    Toggle("Stream responses", isOn: $config.providers[i].stream)
                    ModelKeyField(provider: config.providers[i].name, pasted: $pastedKey)
                    TextField("API key environment variable", text: $config.providers[i].apiKeyEnv, prompt: Text("none (local)"))
                }
                HStack {
                    Button("Add provider") { config.addProvider() }
                    Button("Remove") { config.removeActive() }.disabled(config.providers.count < 2)
                }
            }
            LiveVideoSection(config: config, pastedKey: $liveKey, hostedModel: account.status.live)
            Section("Agent") {
                Picker("Decider", selection: $config.decider) {
                    Text("Auto (attached MCP agent, else built-in)").tag("auto")
                    Text("Attached MCP agent").tag("mcp")
                    Text("Built-in planner").tag("local")
                }
                Picker("Planner provider", selection: $config.agentProvider) {
                    Text("Same as vision provider").tag("")
                    ForEach(config.providers) { Text("\($0.name) (\($0.model))").tag($0.name) }
                }
                Picker("Claude Code model", selection: $config.claudeModel) {
                    Text("Default (Claude Code setting)").tag("")
                    Text("Sonnet (faster)").tag("sonnet")
                    Text("Opus").tag("opus")
                    Text("Haiku (fastest)").tag("haiku")
                }
                Text("Decider and planner provider take effect on the next task after Save. Claude Code model applies when launching `openskydive claude` (use `/model sonnet` inside a running session).")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Model speed", selection: $config.speed) {
                    Text("Fast").tag("fast")
                    Text("Balanced").tag("balanced")
                    Text("Thorough").tag("thorough")
                }
                .pickerStyle(.segmented)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Custom instructions")
                    TextEditor(text: $config.instructions)
                        .font(.system(size: 12))
                        .frame(height: 72)
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.primary.opacity(0.12)))
                }
                HStack {
                    Button("Reset memory…", role: .destructive, action: resetMemory)
                    if !memoryNote.isEmpty { Text(memoryNote).font(.caption).foregroundStyle(.secondary) }
                }
            }
            Section {} footer: {
                Text("Written to \(config.url.path). The service reads it when it starts. Only local-qwen4 has been measured; check a new model's coordinate convention before relying on it.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        // The Save row stays in view below the scrolling form, and an edit left unsaved is written when the page
        // closes (another pane, or the app quits) instead of being dropped.
        .safeAreaInset(edge: .bottom, spacing: 0) { saveBar }
        .onDisappear(perform: saveIfEdited)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in saveIfEdited() }
    }

    private var edited: Bool { config.hasUnsavedChanges || !pastedKey.isEmpty || !liveKey.isEmpty }

    private var saveBar: some View {
        HStack {
            Button("Save") { storeKey(); config.save() }.keyboardShortcut("s")
            Button("Save and restart service") {
                storeKey()
                config.save()
                supervisor.restartOwnedService()
            }
            .disabled(!supervisor.ownsService)
            Spacer()
            if let e = config.error { Text(e).foregroundStyle(.red).font(.caption) }
            else if edited { Text("Unsaved changes").foregroundStyle(.orange).font(.caption) }
            else if config.savedAt != nil { Text("Saved").foregroundStyle(.secondary).font(.caption) }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func saveIfEdited() {
        guard edited else { return }
        storeKey()
        config.save()
    }

    /// A pasted key goes to the Keychain under the provider being edited; the field then clears.
    private func storeKey() {
        if !liveKey.isEmpty { ModelKeys.save(liveKey, for: LiveVideo.name(in: config)); liveKey = "" }
        guard !pastedKey.isEmpty, let i = config.activeIndex else { return }
        ModelKeys.save(pastedKey, for: config.providers[i].name)
        pastedKey = ""
    }

    /// Asks the agent loop to forget, then removes its memory file if one exists.
    private func resetMemory() {
        let alert = NSAlert()
        alert.messageText = String(ui: "Reset what OpenSkydive remembers?")
        alert.informativeText = String(ui: "Learned preferences and past task notes are deleted. Settings stay.")
        alert.addButton(withTitle: String(ui: "Reset"))
        alert.addButton(withTitle: String(ui: "Cancel"))
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        Task {
            var req = URLRequest(url: supervisor.baseURL.appendingPathComponent("agent/memory/reset"))
            req.httpMethod = "POST"
            let status = (try? await URLSession.shared.data(for: req))?.1 as? HTTPURLResponse
            let file = ConnectedAgents.logURL.deletingLastPathComponent().appendingPathComponent("agent-memory.json")
            let removed = (try? FileManager.default.removeItem(at: file)) != nil
            memoryNote = status?.statusCode == 200 || removed ? String(ui: "Memory cleared") : String(ui: "Nothing to clear yet")
        }
    }
}
