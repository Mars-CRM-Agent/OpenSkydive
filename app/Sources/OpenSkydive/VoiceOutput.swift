// The "Voice output" section of the Voice menu (founder 2026-12-22): which Gemini Live voice the live model speaks
// with. The service keeps it (config.json agent.voice, src/agent/voiceconf.js): GET /agent/voice lists the voices
// and the one in use, POST /agent/voice {name} picks one, from the next task. Mars changes the same setting when
// the user says "换个声音" (change_settings). Only a live-video planner speaks (SpeechOutput.swift).
import Foundation
import SwiftUI

@MainActor
final class VoiceOutput: ObservableObject {
    static let shared = VoiceOutput()

    struct Voice: Decodable, Hashable {
        let name: String
        let style: String
        let gender: String
    }
    private struct State: Decodable {
        let name: String
        let voices: [Voice]
    }

    @Published private(set) var name = ""
    @Published private(set) var voices: [Voice] = []

    private var base: URL { URL(string: "http://127.0.0.1:\(AppSettings.shared.servicePort)/agent/voice")! }

    func refresh() { Task { await load(URLRequest(url: base)) } }

    func pick(_ voice: String) {
        var request = URLRequest(url: base)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["name": voice.isEmpty ? "default" : voice])
        name = voice
        Task { await load(request) }
    }

    private func load(_ request: URLRequest) async {
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let state = try? JSONDecoder().decode(State.self, from: data) else { return }
        name = state.name
        voices = state.voices
    }

    /// "Kore · Female, firm"; the model's own voice for "".
    static func title(_ v: Voice) -> Text {
        v.name.isEmpty ? Text("Model's own voice") : Text(verbatim: v.name)
    }

    static func detail(_ v: Voice) -> Text? {
        switch v.gender {
        case "female": Text("Female")
        case "male": Text("Male")
        default: nil
        }
    }
}

/// The rows of the Voice output section, below the input models.
struct VoiceOutputRows: View {
    @ObservedObject var output = VoiceOutput.shared
    let dismiss: () -> Void

    var body: some View {
        ForEach(output.voices, id: \.self) { v in
            GlassMenuRow(title: VoiceOutput.title(v), checked: output.name == v.name, detail: VoiceOutput.detail(v)) {
                dismiss()
                output.pick(v.name)
            }
            .accessibilityIdentifier("voiceOutput.\(v.name.isEmpty ? "default" : v.name)")
        }
    }
}
