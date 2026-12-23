// Settings > Connected Agents: every agent OpenSkydive can work with as a card (AgentCatalog), filtered like
// the voice model cards. Connect opens AgentConnectSheet: a prompt to paste into that agent so it sets itself
// up, and a live check that turns the card to Connected once the agent calls. Below the cards, every client
// the service log has seen (ConnectedAgents), with its calls.
import SwiftUI

struct AgentsSettings: View {
    @State private var agents: [AgentUsage] = []
    @State private var filter = AgentsSettings.startFilter
    /// The first filter (scripted captures: `--show paired`).
    static var startFilter = Filter.all
    @State private var opened: AgentSpec?
    private let catalog = AgentCatalog.all()

    enum Filter: CaseIterable, Hashable {
        case all, desktop, cli, connected
        var symbol: String {
            switch self {
            case .all: return "square.grid.2x2"
            case .desktop: return "macwindow"
            case .cli: return "terminal"
            case .connected: return "checkmark.circle"
            }
        }
        var title: LocalizedStringKey {
            switch self {
            case .all: return "All"
            case .desktop: return "Desktop apps"
            case .cli: return "Command line"
            case .connected: return "Connected"
            }
        }
    }

    private func usage(_ spec: AgentSpec) -> AgentUsage? { agents.first { spec.detects && spec.matches($0.client) } }

    private func shows(_ spec: AgentSpec) -> Bool {
        switch filter {
        case .all: return true
        case .desktop: return spec.kind == .desktop
        case .cli: return spec.kind == .cli
        case .connected: return usage(spec) != nil
        }
    }

    var body: some View {
        SettingsPage(pane: .agents) {
            Section {
                FilterChips(selection: $filter, all: Filter.allCases, symbol: \.symbol, title: \.title)
            } header: {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Connect an agent").font(.title3.weight(.semibold)).foregroundStyle(.primary)
                    Text("Pick your agent and click Connect: OpenSkydive gives you a prompt to paste into it, and the agent sets up the connection itself.")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                .textCase(nil)
            }
            let shown = catalog.filter(shows)
            if shown.isEmpty {
                Section { Text("None of these agents has called OpenSkydive yet.").foregroundStyle(.secondary) }
            }
            ForEach(shown) { card($0) }
            PairedAppsSection()
            activity
        }
        .onAppear {
            agents = ConnectedAgents.load()
            if let id = SettingsPane.initialSheet { opened = catalog.first { $0.id == id } }
        }
        .sheet(item: $opened, onDismiss: { agents = ConnectedAgents.load() }) { AgentConnectSheet(spec: $0) }
    }

    private func card(_ spec: AgentSpec) -> some View {
        let used = usage(spec)
        var chips = [spec.kind == .desktop ? cardChip("macwindow", Text("Desktop app")) : cardChip("terminal", Text("Command line"))]
        if let used {
            chips.insert(cardChip("checkmark.circle.fill", Text("Connected"), tint: .green), at: 0)
            chips.append(cardChip("clock", Text(verbatim: ConnectedAgents.display(used.lastSeen))))
        }
        if spec.guide != nil { chips.append(cardChip("checkmark.seal", Text("Verified setup"))) }
        return SettingsCard(icon: spec.tile, name: Text(verbatim: spec.name), highlight: nil, detail: Text(verbatim: spec.summary),
                            chips: chips, selected: used != nil) {
            if used != nil {
                Button("Set up again") { opened = spec }
            } else {
                Button { opened = spec } label: { Label("Connect", systemImage: "link") }.buttonStyle(.borderedProminent)
            }
        } extra: { EmptyView() }
    }

    private var activity: some View {
        Section {
            if agents.isEmpty {
                Text("No agent has called the service yet.").foregroundStyle(.secondary)
            }
            ForEach(agents) { a in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(a.client).font(.system(size: 13, weight: .semibold))
                        Text("Last: \(a.lastCall) · \(ConnectedAgents.display(a.lastSeen))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if a.calls == 0 {
                        Text("Connected").foregroundStyle(.green)
                    } else {
                        Text(a.unit == "runs" ? "\(a.calls) runs" : "\(a.calls) calls").monospacedDigit()
                    }
                    if a.failures > 0 { Text("· \(a.failures) failed").foregroundStyle(.orange).monospacedDigit() }
                }
            }
        } header: {
            HStack {
                Text("Connected agents")
                Spacer()
                Button { agents = ConnectedAgents.load() } label: { Image(systemName: "arrow.clockwise") }
                    .buttonStyle(.borderless)
                    .help("Reload the connected agents")
                    .accessibilityLabel("Reload")
            }
        } footer: {
            let endpoint = "http://127.0.0.1:\(String(AppSettings.shared.servicePort))/mcp"
            HStack(alignment: .firstTextBaseline) {
                Text("Another agent: point its MCP config at \(endpoint) (Streamable HTTP). From \(ConnectedAgents.logURL.path).")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                CopyButton(text: endpoint, title: "Copy URL").controlSize(.small)
            }
        }
    }
}

/// A row of filter chips over any CaseIterable filter, styled like the voice model filters (FlowChips).
struct FilterChips<F: Hashable>: View {
    @Binding var selection: F
    var all: [F]
    var symbol: KeyPath<F, String>
    var title: KeyPath<F, LocalizedStringKey>

    var body: some View {
        WrapLayout(spacing: 8) {
            ForEach(all, id: \.self) { f in
                let on = f == selection
                Button { selection = f } label: {
                    Label(f[keyPath: title], systemImage: f[keyPath: symbol])
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(on ? Color.accentColor : .primary)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Capsule().fill(on ? Color.accentColor.opacity(0.12) : Color.secondary.opacity(0.08)))
                        .overlay(Capsule().strokeBorder(on ? Color.accentColor : Color.secondary.opacity(0.25), lineWidth: on ? 1.5 : 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 2)
    }
}
