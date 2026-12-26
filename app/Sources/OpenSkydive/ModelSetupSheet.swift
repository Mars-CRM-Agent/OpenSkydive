// The sheet behind Set up on a local model card (ModelCardsSection): 1. start the model server, by hand or by
// pasting a prompt into any agent that can run commands on this Mac, 2. check that the server answers and lists
// the model, 3. use it. LocalModelProbe asks the server's OpenAI-compatible GET /models.
import SwiftUI

enum LocalModelProbe {
    /// The model ids the server lists, or nil when it does not answer within two seconds.
    static func models(_ baseUrl: String) async -> [String]? {
        guard let url = URL(string: baseUrl.trimmingCharacters(in: .whitespaces))?.appendingPathComponent("models") else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 2
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        let list = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return (list?["data"] as? [[String: Any]])?.compactMap { $0["id"] as? String } ?? []
    }

    /// oMLX's own default port. The shipped preset names 8130, so both are asked (issue #253, src/local-preset.js).
    static let alternate = "http://127.0.0.1:8000/v1"

    static func addresses(_ entry: ProviderEntry) -> [String] {
        let shipped = entry.name == ProviderEntry.localDefault.name && entry.baseUrl == ProviderEntry.localDefault.baseUrl
        return shipped ? [entry.baseUrl, alternate] : [entry.baseUrl]
    }

    /// The first of the entry's addresses that answers, with what it lists.
    static func find(_ entry: ProviderEntry) async -> (base: String, ids: [String])? {
        for base in addresses(entry) {
            if let ids = await models(base) { return (base, ids) }
        }
        return nil
    }
}

struct ModelSetupSheet: View {
    let preset: ModelPreset
    /// Takes the address that answered, or nil when none did.
    var use: (String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var checking = false
    @State private var found: [String]??
    @State private var answering: String?

    private var base: String { preset.entry.baseUrl }
    private var model: String { preset.entry.model }
    private var isOllama: Bool { preset.id == ModelPreset.ollama.id }

    private var prompt: String {
        isOllama
            ? String(ui: "Set up a local vision model for OpenSkydive on this Mac. Install Ollama (from ollama.com or with Homebrew) and make sure it is running, then run `ollama pull \(model)`. When it is done, check that GET \(base)/models lists \(model) and tell me.")
            : String(ui: "Set up a local vision model for OpenSkydive on this Mac. Install oMLX (or another MLX server for Apple silicon) and serve a Qwen vision-language model, Qwen4-35B-A3B if this Mac has the memory for it, otherwise a smaller Qwen vision model, as an OpenAI-compatible API at \(base) under the model name \(model). Make it start again after a restart. When it runs, check that GET \(base)/models lists \(model) and tell me which model it serves.")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 12) {
                BrandTile(symbol: "desktopcomputer")
                VStack(alignment: .leading, spacing: 3) {
                    Text("Set up \(preset.title)").font(.title2.weight(.semibold))
                    Text("OpenSkydive talks to a model server on this Mac at \(answering ?? base).").foregroundStyle(.secondary)
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SetupStep(n: 1, title: "Start the model server") {
                        if isOllama {
                            Text("Install Ollama from ollama.com and open it, then download the model in Terminal:")
                            SnippetBox(text: "ollama pull \(model)", maxHeight: 40)
                        } else {
                            Text("Serve a Qwen vision model with oMLX or another OpenAI-compatible server for Apple silicon, under the model name \(model).")
                        }
                        Text("Or let an agent do it: copy this prompt into Claude Code, Codex, WorkBuddy or any agent that can run commands on this Mac.")
                            .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        SnippetBox(text: prompt, maxHeight: 120)
                        CopyButton(text: prompt, title: "Copy prompt")
                    }
                    SetupStep(n: 2, title: "Check that it answers") {
                        HStack {
                            Button { Task { await check() } } label: { Label("Check connection", systemImage: "bolt.horizontal.circle") }
                                .disabled(checking)
                            if checking { ProgressView().controlSize(.small) }
                        }
                        result
                    }
                    SetupStep(n: 3, title: "Use it") {
                        Text("OpenSkydive adds this model, makes it the active one and restarts its service.").foregroundStyle(.secondary)
                        Button("Use this model") { use(answering); dismiss() }
                            .buttonStyle(.borderedProminent)
                            .disabled(found??.isEmpty != false)
                    }
                }
                .padding(.trailing, 4)
            }
            HStack {
                Link("Models and coordinate conventions", destination: URL(string: "https://github.com/Mars-CRM-Agent/OpenSkydive/blob/main/docs/models.md")!)
                    .font(.callout)
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(22)
        .frame(width: 580, height: 600)
        .task { await check() }
    }

    @ViewBuilder private var result: some View {
        switch found {
        case .none: EmptyView()
        case .some(.none):
            Label("Nothing answers at \(LocalModelProbe.addresses(preset.entry).joined(separator: " · ")) yet.", systemImage: "xmark.circle").foregroundStyle(.secondary)
        case .some(.some(let ids)) where ids.contains(model):
            Label("Running and serving \(model).", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        case .some(.some(let ids)):
            Label("The server answers but does not list \(model). It lists: \(ids.isEmpty ? "—" : ids.joined(separator: ", ")). Set Model under Provider below to one of these after you use it.",
                  systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func check() async {
        checking = true
        let server = await LocalModelProbe.find(preset.entry)
        answering = server?.base
        found = .some(server?.ids)
        checking = false
    }

}
