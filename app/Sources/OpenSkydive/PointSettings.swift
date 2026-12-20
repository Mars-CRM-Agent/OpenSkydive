// Settings > Voice > Point shots: whether a pointing word or a click while listening takes a shot, and the
// folder the shots are kept in (the service's GET /point), with a button that opens it in Finder.
import SwiftUI

struct PointSettingsSection: View {
    @ObservedObject var settings: AppSettings
    @State private var folder: String?

    var body: some View {
        Section("Point shots") {
            Toggle("Take a shot when I say “this” or “here”", isOn: $settings.pointShots)
            Toggle("Also take one where I click while listening", isOn: $settings.pointClickMarks)
            Text("A shot is the screen under the pointer with a numbered red ring and your words. Shots of one request are kept together in a folder with a note, and the agent can forward them to an Orca bot or a model.")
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
            folder = await client.pointFolder()
        }
    }

    private func open() {
        guard let folder else { return }
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        NSWorkspace.shared.open(URL(fileURLWithPath: folder, isDirectory: true))
    }
}
