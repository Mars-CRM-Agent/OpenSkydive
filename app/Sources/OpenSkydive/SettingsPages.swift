// Settings panes for Service and Permissions (Connected Agents: AgentsSettings.swift).
import SwiftUI

struct ServiceSettings: View {
    @ObservedObject var supervisor: ServiceSupervisor
    @State private var showLogs = false

    var body: some View {
        SettingsPage(pane: .service) {
            Section("Service") {
                LabeledContent("Status", value: supervisor.status)
                LabeledContent("Endpoint", value: supervisor.baseURL.appendingPathComponent("mcp").absoluteString)
                LabeledContent("Version", value: supervisor.health?.version ?? "—")
                LabeledContent("Vision provider", value: supervisor.health?.provider ?? "—")
                LabeledContent("Model", value: supervisor.health?.model ?? "—")
                LabeledContent("MCP tools", value: supervisor.health?.models?.mcpLabel ?? "—")
                    .help(supervisor.health?.models?.mcpHelp ?? "")
                LabeledContent("Started", value: supervisor.health?.started.map(ConnectedAgents.display) ?? "—")
            }
            Section {
                HStack {
                    // Also after the service exited (#157).
                    Button("Restart service") { supervisor.restartOwnedService() }.disabled(!supervisor.canRestart)
                    Button("Open service log") { NSWorkspace.shared.open(ConnectedAgents.logURL) }
                    // The Account page cannot reach a stopped service; logs still go, without it (OfflineLogs).
                    if supervisor.isDown { Button("Send logs to support…") { showLogs = true } }
                }
            } footer: {
                Text(supervisor.canRestart
                     ? "The app hosts this service and stops it when you quit."
                     : "Another process (for example a LaunchAgent) runs this service; restart it there to apply changes.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .sheet(isPresented: $showLogs) { AccountLogsSheet(client: AccountClient(base: supervisor.baseURL)) }
    }
}

/// Live status of each macOS approval, with a way to ask for the missing ones, plus permanent high-risk app grants.
struct PermissionsSettings: View {
    @ObservedObject var supervisor: ServiceSupervisor
    var onboarding: () -> Void
    @StateObject private var status = PermissionStatus()
    @State private var grants: [HighRiskGrant] = []
    @State private var grantsLoaded = false

    var body: some View {
        SettingsPage(pane: .permissions) {
            Section {
                ForEach(Permission.allCases) { p in
                    let granted = status.granted[p] == true
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.title)
                            Text(p.detail).font(.caption).foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        if granted {
                            Label("Granted", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                        } else {
                            Button("Allow…") { p.request() }
                        }
                    }
                }
            } footer: {
                Text("macOS ties each approval to OpenSkydive.app. Turning one off in System Settings takes effect at once.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Section { Button("Review permissions…", action: onboarding) }
            Section {
                if grants.isEmpty {
                    Text(grantsLoaded
                         ? String(ui: "No sensitive apps are permanently allowed.")
                         : String(ui: "Loading authorized apps…"))
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(grants) { g in
                        HStack(alignment: .center, spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: g.name)
                                Text(verbatim: g.id).font(.caption.monospaced()).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Revoke") { Task { await revoke(g.id) } }
                                .accessibilityIdentifier("revokeHighRisk:\(g.id)")
                        }
                    }
                }
            } header: {
                Text("Authorized sensitive apps")
            } footer: {
                Text("Apps you chose \"Allow Always\" for. Revoking takes effect immediately on the next action. Password managers, terminals and iPhone Mirroring are never controlled.")
                    .font(.caption).foregroundStyle(.secondary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .onAppear { status.start() }
        .onDisappear { status.stop() }
        .task(id: supervisor.health?.started) { await loadGrants() }
        .onReceive(NotificationCenter.default.publisher(for: HighRiskConsentCenter.grantsChanged)) { _ in
            Task { await loadGrants() }
        }
    }

    private func loadGrants() async {
        if let list = await ConsentClient(base: supervisor.baseURL).listGrants() {
            grants = list
        }
        grantsLoaded = true
    }

    private func revoke(_ appID: String) async {
        _ = await ConsentClient(base: supervisor.baseURL).revokeGrant(appID)
        await loadGrants()
    }
}
