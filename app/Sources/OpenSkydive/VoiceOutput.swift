// The voice OpenSkydive speaks in (founder 2026-12-22): one catalog of Gemini and Doubao voices, kept by the service
// (config.json agent.voice, src/agent/voiceconf.js) and shared by the Voice menu's "Voice output" section, the
// Settings > Voice picker (VoicePicker.swift) and the agent, which switches it when the user says "换成男声".
// GET /agent/voice lists the voices and the one in use, POST /agent/voice {name} picks one, and
// POST /agent/voice/preview {name, lang} returns a free sample that plays through SpeechOutput. Never a system voice.
import Foundation
import SwiftUI

@MainActor
final class VoiceOutput: ObservableObject {
    static let shared = VoiceOutput()

    struct Voice: Decodable, Hashable {
        let name: String
        let label: [String: String]
        let style: [String: String]
        let gender: String
        let provider: String
    }
    private struct State: Decodable {
        let name: String
        let voices: [Voice]
    }
    private struct Sample: Decodable {
        let audio: String?
        let rate: Double?
        let error: String?
    }

    @Published private(set) var name = ""
    @Published private(set) var voices: [Voice] = []
    /// The voice whose sample is loading or playing, and why the last sample failed.
    @Published private(set) var previewing: String?
    @Published private(set) var previewError: String?

    private var port: Int { AppSettings.shared.servicePort }
    private var base: URL { URL(string: "http://127.0.0.1:\(port)/agent/voice")! }

    func refresh() { Task { await load(URLRequest(url: base)) } }

    func pick(_ voice: String) {
        name = voice
        Task { await load(post(base, ["name": voice.isEmpty ? "default" : voice])) }
    }

    /// Plays the voice's sample in the language the app shows.
    func preview(_ voice: String) {
        let lang = AppLanguage.running.hasPrefix("zh") ? "zh" : "en"
        previewing = voice
        previewError = nil
        Task {
            defer { if previewing == voice { previewing = nil } }
            guard let (data, _) = try? await URLSession.shared.data(for: post(base.appendingPathComponent("preview"), ["name": voice, "lang": lang])),
                  let sample = try? JSONDecoder().decode(Sample.self, from: data) else { previewError = String(ui: "Voice feedback is unavailable right now"); return }
            guard let audio = sample.audio.flatMap({ Data(base64Encoded: $0) }) else {
                previewError = ["signed_out", "unauthorized"].contains(sample.error ?? "")
                    ? String(ui: "Sign in to hear the voices") : String(ui: "Voice feedback is unavailable right now")
                return
            }
            SpeechOutput.shared.stop("preview")
            SpeechOutput.shared.play(audio, rate: sample.rate ?? 24000, key: "preview-\(voice)-\(Date().timeIntervalSince1970)")
        }
    }

    private func post(_ url: URL, _ body: [String: String]) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        request.timeoutInterval = 35
        return request
    }

    private func load(_ request: URLRequest) async {
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let state = try? JSONDecoder().decode(State.self, from: data) else { return }
        name = state.name
        voices = state.voices
    }

    /// The voice's name in the language the app shows; "Default voice" for "".
    static func title(_ v: Voice) -> Text {
        v.name.isEmpty ? Text("Default voice") : Text(verbatim: v.label[AppLanguage.running] ?? v.label["en"] ?? v.name)
    }

    /// "Female · Gemini · Calm".
    static func detail(_ v: Voice) -> Text? {
        let gender = v.gender == "male" ? String(ui: "Male") : String(ui: "Female")
        let provider: String? = PairedBarNames.active ? nil : v.provider == "doubao" ? String(ui: "Doubao") : "Gemini"
        let style = v.style[AppLanguage.running] ?? v.style["en"]
        return Text(verbatim: [gender, provider, style].compactMap { $0 }.joined(separator: " · "))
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
