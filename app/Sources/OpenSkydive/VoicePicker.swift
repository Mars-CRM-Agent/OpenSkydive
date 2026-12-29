// Settings > Voice > Voices (founder 2026-12-22: "在设置 > Voice 里加「声音」选择包，列出可选的 Gemini 和豆包音色，可试听"):
// every catalog voice with its gender, provider and style, the one in use checked, and a Preview button that plays
// the voice's sample (VoiceOutput.preview). Same data as the Voice menu and the agent's voice switch.
import SwiftUI

struct VoicePicker: View {
    @ObservedObject var output = VoiceOutput.shared

    var body: some View {
        Section("Voices") {
            ForEach(output.voices, id: \.self) { v in
                HStack(spacing: 10) {
                    Image(systemName: output.name == v.name ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(output.name == v.name ? Color.accentColor : .secondary)
                    VStack(alignment: .leading, spacing: 2) {
                        VoiceOutput.title(v)
                        if !v.name.isEmpty { VoiceOutput.detail(v)?.font(.caption).foregroundStyle(.secondary) }
                    }
                    Spacer()
                    if !v.name.isEmpty {
                        Button {
                            output.preview(v.name)
                        } label: {
                            if output.previewing == v.name { ProgressView().controlSize(.small) } else { Label("Preview", systemImage: "play.circle") }
                        }
                        .buttonStyle(.borderless)
                        .accessibilityIdentifier("voicePicker.preview.\(v.name)")
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture { output.pick(v.name) }
                .accessibilityIdentifier("voicePicker.\(v.name.isEmpty ? "default" : v.name)")
            }
            if let error = output.previewError { Text(verbatim: error).font(.caption).foregroundStyle(.secondary) }
            Text("Mars speaks in this voice. You can also just say \"switch to a female voice\", \"switch to a male voice\" or a voice's name, such as \"switch to Cedar\". Previews are free; spoken feedback costs about 0.3 credits a task. When the online voice is unavailable, Mars stays silent.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .id("voices")
        .task {
            // Again every 2 s while the list is empty: Settings can open before the service answers.
            output.refresh()
            while output.voices.isEmpty, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                output.refresh()
            }
        }
    }
}
