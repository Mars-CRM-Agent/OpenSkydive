// Settings > Voice > Point shots: whether a pointing word or a click while listening takes a shot, how a
// forward the user asks for goes (in the background or pasted into the app they name), and the
// folder the shots are kept in (the service's GET /point), with a button that opens it in Finder.
import SwiftUI

struct PointSettingsSection: View {
    @ObservedObject var settings: AppSettings
    @State private var folder: String?

    var body: some View {
        Section("Point shots") {
            Toggle("Take a shot when I say “this” or “here”", isOn: $settings.pointShots)
            Toggle("Also take one where I click while listening", isOn: $settings.pointClickMarks)
            Picker("When I ask to send them", selection: $settings.pointForwardMode) {
                Text("Send in the background (recommended)").tag("background")
                Text("Paste into the app I name").tag("paste")
            }
            Text("In the background, shots go to an Orca bot or terminal, or to the model, without touching your screen. Pasting brings the app you name to the front and pastes the shots and your words into its input box for you to send; it uses the clipboard and gives it back after.")
                .font(.caption).foregroundStyle(.secondary)
            Text("A shot is the screen under the pointer with a numbered red ring and your words. Shots of one request are kept together in a folder with a note, and the agent can forward them when you ask.")
                .font(.caption).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline) {
                Text("Folder")
                Spacer()
                Text(folder ?? String(ui: "Starting…"))
                    .font(.caption).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                Button("Open") { open() }.disabled(folder == nil)
            }
        }
        .task {
            let client = AgentClient(base: URL(string: "http://127.0.0.1:\(settings.servicePort)")!)
            // The service may still be starting (Settings opened with the app): ask again for a while.
            for _ in 0..<20 {
                if let f = await client.pointFolder() { folder = f; break }
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
    }

    private func open() {
        guard let folder else { return }
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        NSWorkspace.shared.open(URL(fileURLWithPath: folder, isDirectory: true))
    }
}
