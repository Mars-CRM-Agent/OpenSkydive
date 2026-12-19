// Settings > Voice: first the voice model cards (VoiceLocalSection: local, built-in and online, to
// download, use, set up or delete), then realtime audio, listen on open, what an icon click opens, the
// vocabulary and the rewrite.
import SwiftUI

struct VoiceSettingsSection: View {
    @ObservedObject var settings: AppSettings
    @ObservedObject var local = LocalVoiceModels.shared

    var body: some View {
        Group {
        // The models come first: picking one is what this page is for (the command bar's Voice capsule
        // picks among the same ones). Each card holds its own settings (Apple's language, Doubao's keys).
        VoiceLocalSection(settings: settings, local: local)
        Section("Realtime audio") {
            Toggle("Send my voice straight to the agent (Gemini Live)", isOn: Binding(
                get: { settings.speechEngine == LiveAudio.engine },
                set: { settings.speechEngine = $0 ? LiveAudio.engine : "apple" }))
            Text("No speech recognizer and no intent check: Gemini Live hears you and starts, corrects or stops the task itself, about a second after you stop talking. A Live video planner hears you directly while it works. Uses the Gemini API key from Settings > Model > Live video; your audio goes to Google while voice input is on.")
                .font(.caption).foregroundStyle(.secondary)
        }
        Section("Voice") {
            Toggle("Start listening when the command bar opens", isOn: $settings.listenOnOpen)
            Picker("Clicking the icon opens", selection: $settings.iconClick) {
                ForEach(IconClick.allCases) { Text($0.label).tag($0) }
            }
            Text("The Dock icon and the mark shown while a task runs. The shortcut and the menu follow the switch above.")
                .font(.caption).foregroundStyle(.secondary)
            Toggle("Speak replies aloud", isOn: $settings.speakReplies)
            VocabularyRow(settings: settings)
            Toggle("Rewrite what I say before sending", isOn: $settings.voiceRewrite)
            Text("The agent's model fixes misheard words against the vocabulary, adds punctuation and drops filler words, in the same call that checks a take is meant for the agent.")
                .font(.caption).foregroundStyle(.secondary)
        }
        }
    }

}
