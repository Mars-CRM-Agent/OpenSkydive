// Settings › Browsers (issue #65): the browsers installed on this Mac, each with its own switch, off by default.
// The list comes from the service (GET /browsers, src/executor/browsers.js); a switch writes the config file
// (BrowserControl) and applies to the next input at once. Turning one on asks first and says what it allows.
import SwiftUI

struct BrowserSettings: View {
    @ObservedObject var supervisor: ServiceSupervisor
    @State private var browsers: [Row] = []
    @State private var loaded = false
    @State private var failed = false
    @State private var mcp = BrowserControl.mcpAllowed()

    struct Row: Identifiable, Decodable { let id: String; let name: String; var on: Bool }

    var body: some View {
        SettingsPage(pane: .browsers) {
            Section {
                if browsers.isEmpty {
                    Text(failed ? String(ui: "The service is not running, so the browsers on this Mac cannot be listed.")
                         : loaded ? String(ui: "No supported browser found on this Mac.") : String(ui: "Looking for browsers…"))
                        .foregroundStyle(.secondary)
                }
                ForEach(browsers) { b in
                    Toggle(isOn: Binding(get: { b.on }, set: { flip(b, to: $0) })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: b.name)
                            Text(b.on ? String(ui: "On: OpenSkydive can click and type in \(b.name).")
                                 : String(ui: "Off: OpenSkydive can open pages in \(b.name) but never clicks or types in it."))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            } header: {
                Text("Browsers OpenSkydive may control")
            } footer: {
                Text("On by default. A browser holds your signed-in accounts, so turn off any browser you do not want OpenSkydive to use. Password managers and terminals are never controlled.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Section {
                Toggle("Let connected agents control browsers", isOn: Binding(get: { mcp }, set: { on in BrowserControl.setMcp(on); mcp = BrowserControl.mcpAllowed() }))
            } footer: {
                Text("Agents connected over MCP (Claude Code, Cursor and others) can click and type in the browsers above only after you allow it here once. It stays allowed until you turn it off. The command bar does not need this.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .task(id: supervisor.health?.started) { await load() }
    }

    private func flip(_ b: Row, to on: Bool) {
        if on { BrowserControl.confirmAndEnable(b.id, name: b.name) } else { BrowserControl.set(b.id, on: false) }
        let now = BrowserControl.enabled()
        for i in browsers.indices { browsers[i].on = now.contains(browsers[i].id) }
    }

    private func load() async {
        struct Body: Decodable { let browsers: [Row] }
        do {
            let (data, _) = try await URLSession.shared.data(from: supervisor.baseURL.appendingPathComponent("browsers"))
            browsers = try JSONDecoder().decode(Body.self, from: data).browsers
            failed = false
        } catch { failed = true }
        loaded = true
    }
}
