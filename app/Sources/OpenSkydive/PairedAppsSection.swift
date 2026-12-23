// Settings › Agents › Paired apps (docs/clients/pairing.md): every app the user allowed in the pairing window, with
// what it may do and a Remove button that revokes its token at once.
import SwiftUI

struct PairedAppsSection: View {
    @State private var apps: [PairedApp]
    @State private var confirming: PairedApp?
    private let preview: Bool

    /// Sample rows for scripted captures (`--show paired`).
    static var sample: [PairedApp]?

    init(preview: [PairedApp]? = PairedAppsSection.sample) {
        _apps = State(initialValue: preview ?? [])
        self.preview = preview != nil
    }

    var body: some View {
        Section {
            if apps.isEmpty {
                Text("No app is paired. An app asks to pair from its own settings; OpenSkydive then shows a pairing code.")
                    .foregroundStyle(.secondary)
            }
            ForEach(apps) { app in
                HStack(spacing: 10) {
                    Image(systemName: "link").foregroundColor(Color(nsColor: .secondaryLabelColor)) // .secondary drew white in light mode here
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: app.name).font(.system(size: 13, weight: .semibold))
                        Text("Paired \(app.created) · \(scopeLine(app))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Remove") { confirming = app }
                }
            }
        } header: {
            HStack {
                Text("Paired apps")
                Spacer()
                Button { Task { await reload() } } label: { Image(systemName: "arrow.clockwise") }
                    .buttonStyle(.borderless)
            }
        }
        .task { if !preview { await reload() } }
        .confirmationDialog(Text("Remove \(confirming?.name ?? "")?"), isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } })) {
            Button("Remove", role: .destructive) {
                if let app = confirming { Task { await PairedBar.shared.revoke(app.id); await reload() } }
                confirming = nil
            }
        } message: {
            Text("It can no longer open the command bar or start tasks until it pairs again.")
        }
    }

    private func reload() async {
        guard !preview else { return }
        apps = await PairedBar.shared.paired()
    }

    private func scopeLine(_ app: PairedApp) -> String {
        var parts: [String] = []
        if app.scopes.contains("ui.command_bar") { parts.append(String(ui: "Command bar")) }
        if app.scopes.contains("account.handoff") { parts.append(String(ui: "Sign-in")) }
        if app.scopes.contains("agent.task") { parts.append(String(ui: "Tasks")) }
        if app.scopes.contains("mcp") { parts.append("MCP") }
        return parts.joined(separator: ", ")
    }
}
