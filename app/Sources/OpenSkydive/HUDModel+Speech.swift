// Spoken feedback in the command bar (founder 2026-12-22): only a live-video planner speaks, with its own voice
// (Gemini Live, Mars-Live, Doubao Seed-Realtime; SpeechOutput.swift plays it). In screenshot mode the bar is silent.
// The user talks over the voice to interrupt it, turns it off with the speaker button, Settings > Voice, or by saying
// "别说话了", and on again with "打开语音反馈".
import Foundation

extension HUDModel {
    /// A `voice` event of the run in this bar: play its audio, note its words, or drop an interrupted generation.
    func voiceEvent(_ chunk: VoiceChunk) {
        if let flush = chunk.flush { SpeechOutput.shared.flush(chunk.key, reason: flush); return }
        guard settings.speakReplies, mine(chunk.runID) else { return }
        if let error = chunk.error { // silent, never a system voice: the bar says why
            SpeechOutput.shared.note("voice unavailable \(error)")
            listeningLanguage = ["signed_out", "unauthorized", "plan_required", "credits_exhausted"].contains(error)
                ? String(ui: "Voice feedback needs a signed-in plan") : String(ui: "Voice feedback is unavailable right now")
            return
        }
        if let text = chunk.text { SpeechOutput.shared.words(text, key: chunk.key) }
        if let audio = chunk.audio { SpeechOutput.shared.play(audio, rate: chunk.rate, key: chunk.key) }
    }

    /// A push-to-talk take: "别说话了" switches spoken feedback instead of reaching the task; the check is a pattern on
    /// the service, no model, so the take is not held up. `settled`: the take's early action has been told its final text.
    func deliverPushToTalk(_ heard: String, point: [String: Any]? = nil, after settled: @escaping @MainActor () async -> Void = {}) {
        let previous = voice.delivery
        voice.delivery = Task {
            await previous?.value
            await settled()
            if let on = await client.intent(heard, commandsOnly: true, timeout: 1)?.feedback { setVoiceFeedback(on); return }
            submit(heard, point: point)
        }
    }

    /// The command bar's speaker button.
    func toggleVoiceFeedback() { setVoiceFeedback(!settings.speakReplies) }

    func setVoiceFeedback(_ on: Bool) {
        settings.speakReplies = on // AppSettings stops any speech when it goes off
        listeningLanguage = on ? String(ui: "Voice feedback on") : String(ui: "Voice feedback off")
    }
}
