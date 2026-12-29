// The Settings sidebar, laid out like System Settings: the app row on top, then the panes in groups with
// their drawn icons. Also the page frame every pane uses: a header card (large icon, title, one sentence)
// above the pane's grouped form.
import SwiftUI

struct SettingsSidebar: View {
    @ObservedObject var supervisor: ServiceSupervisor
    @ObservedObject var account: AccountModel
    @Binding var selection: SettingsPane
    let query: String

    var body: some View {
        List(selection: Binding(get: { selection }, set: { if let p = $0, !p.isAction { selection = p } })) {
            if query.isEmpty {
                // Not a tagged row: a second selectable row for Service would highlight with it.
                Button { selection = .service } label: { appRow }.buttonStyle(.plain)
            }
            // One list with an empty row between the meaning groups, as in System Settings: a section per
            // group would add the sidebar's own section spacing, wider still.
            ForEach(Array(groups.enumerated()), id: \.offset) { index, group in
                if index > 0 || query.isEmpty { groupGap }
                ForEach(group) { pane in
                    if pane.isAction {
                        // Not a tagged row: Contact Support opens the support window at once, and the
                        // selection stays on the page that was open.
                        Button { SupportWindow.shared.show() } label: { row(pane).contentShape(Rectangle()) }
                            .buttonStyle(.plain)
                    } else {
                        row(pane).tag(pane)
                    }
                }
            }
            if groups.isEmpty {
                Text("No results for “\(query)”").foregroundStyle(.secondary)
            }
        }
        .listStyle(.sidebar)
    }

    /// An empty, unselectable row. The sidebar keeps every row at its minimum row height (about 28 pt; neither
    /// defaultMinListRowHeight nor sidebarRowSize lowers it), so the gap is one blank row.
    private var groupGap: some View {
        Color.clear.frame(height: 1).selectionDisabled().accessibilityHidden(true)
    }

    /// Signed out, an account-only pane stays selectable (its page asks the user to sign in) but is dimmed and locked.
    private func row(_ pane: SettingsPane) -> some View {
        let locked = pane.needsAccount && account.loaded && !account.status.signedIn
        return HStack(spacing: 0) {
            Label { Text(pane.title) } icon: { SettingsIcon(pane: pane, size: 22).saturation(locked ? 0 : 1) }
                .labelStyle(SidebarRowLabel())
            Spacer(minLength: 4)
            if locked {
                Image(systemName: "lock.fill").font(.system(size: 10)).foregroundStyle(.secondary)
                    .accessibilityLabel(Text("Sign in to unlock"))
            }
        }
        .opacity(locked ? 0.45 : 1)
        .help(locked ? String(ui: "Sign in to unlock syncing skills and memory") : "")
    }

    private var groups: [[SettingsPane]] {
        SettingsPane.groups.map { $0.filter { $0.matches(query) } }.filter { !$0.isEmpty }
    }

    /// The app in place of System Settings' account row: icon, name, service state. Selecting it opens Service.
    private var appRow: some View {
        HStack(spacing: 10) {
            AppIconTile(size: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: "OpenSkydive").font(.system(size: 13, weight: .semibold))
                Text(serviceLine).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .padding(.vertical, 3)
    }

    private var serviceLine: String {
        let version = supervisor.health?.version.map { " · v\($0)" } ?? ""
        switch supervisor.mode {
        case .probing: return String(ui: "Service starting…")
        case .starting: return String(ui: "Service starting…")
        case .external, .owned: return String(ui: "Service running") + version
        case .down: return String(ui: "Service stopped")
        }
    }
}

/// Icon and title with System Settings' spacing.
private struct SidebarRowLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) { configuration.icon; configuration.title }.padding(.vertical, 1)
    }
}

/// A pane's page: the header card, then the pane's sections in one grouped form on the window glass.
struct SettingsPage<Content: View>: View {
    let pane: SettingsPane
    @ViewBuilder var content: Content

    var body: some View {
        ScrollViewReader { proxy in
            Form {
                Section { SettingsPageHeader(pane: pane) }
                content
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .task {
                // `--settings-section <id>` scrolls to that section once (scripted screenshots, e.g. "voices").
                guard let i = CommandLine.arguments.firstIndex(of: "--settings-section"), i + 1 < CommandLine.arguments.count else { return }
                // Again as the page fills in (model cards and the voice list load after the window opens).
                for delay in [1, 2, 2, 3] {
                    try? await Task.sleep(for: .seconds(delay))
                    proxy.scrollTo(CommandLine.arguments[i + 1], anchor: .top)
                }
            }
        }
    }
}

struct SettingsPageHeader: View {
    let pane: SettingsPane

    var body: some View {
        VStack(spacing: 8) {
            SettingsIcon(pane: pane, size: 60)
            Text(pane.title).font(.system(size: 22, weight: .bold))
            Text(pane.summary)
                .font(.system(size: 13)).foregroundStyle(.secondary)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .padding(.horizontal, 8)
    }
}
