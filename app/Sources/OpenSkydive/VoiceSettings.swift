// Settings > Voice: first the voice model cards (VoiceLocalSection: local, built-in and online, to
// download, use, set up or delete), then realtime audio, listen on open, voice mode on launch, the vocabulary, the rewrite, the voice Mars
// speaks in (VoicePicker) and point shots.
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
            Toggle("Start voice mode when OpenSkydive opens", isOn: $settings.voiceOnLaunch)
            Toggle("Voice feedback", isOn: $settings.speakReplies)
            Text("Mars says what it starts, how it goes and the result in a Gemini voice, never a system voice: with Live video on (Settings > Model) the live model speaks itself; otherwise short lines are spoken through your plan, about 0.3 credits a task. Without an online voice it stays silent and the command bar says why. Talk over it to interrupt; say \"stop talking\" or use the speaker button in the command bar to turn it off.")
                .font(.caption).foregroundStyle(.secondary)
            VocabularyRow(settings: settings)
            Toggle("Rewrite what I say before sending", isOn: $settings.voiceRewrite)
            Text("The agent's model fixes misheard words against the vocabulary, adds punctuation and drops filler words, in the same call that checks a take is meant for the agent.")
                .font(.caption).foregroundStyle(.secondary)
            LabeledContent("Send after a pause of") {
                HStack {
                    Slider(value: Binding(get: { settings.voicePause }, set: { settings.voicePause = VoicePause.clamp($0) }),
                           in: VoicePause.range, step: VoicePause.step).frame(width: 200)
                    Text(verbatim: String(ui: "\(String(format: "%.1f", settings.voicePause)) s")).monospacedDigit().frame(width: 52, alignment: .trailing)
                }
            }
            Text("In voice mode, what you said is sent once you have stopped talking for this long. Make it longer if a pause to think sends half an instruction, shorter to send sooner.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .id("voice-feedback") // --settings-section voice-feedback (scripted screenshots)
        VoicePicker()
        PointSettingsSection(settings: settings)
        }
    }

}
