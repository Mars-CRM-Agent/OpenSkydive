// Spoken feedback in the command bar (founder 2026-12-22), always in a Gemini or Doubao voice, never a system voice:
// a live-video planner speaks itself (Gemini Live, Mars-Live, Doubao Seed-Realtime); otherwise the service speaks
// short lines through the account's speech route (src/agent/tts.js). SpeechOutput.swift plays both.
// The user talks over the voice to interrupt it, turns it off with the speaker button, Settings > Voice, or by saying
// "别说话了", and on again with "打开语音反馈".
import Foundation

extension HUDModel {
    /// A `voice` event of the run in this bar: play its audio, note its words, or drop an interrupted generation.
    func voiceEvent(_ chunk: VoiceChunk) {
        if let flush = chunk.flush { SpeechOutput.shared.flush(chunk.key, reason: flush); return }
        guard settings.speakReplies, consent == nil, ownsVoice(chunk.runID) else { return } // a payment question is not talked over
        if let error = chunk.error { // silent, never a system voice: the bar and the result card say why
            SpeechOutput.shared.note("voice unavailable \(error)")
            let reason = ["signed_out", "unauthorized", "plan_required", "credits_exhausted"].contains(error)
                ? String(ui: "Voice feedback needs a signed-in plan") : String(ui: "Voice feedback is unavailable right now")
            listeningLanguage = reason
            guard phase != .idle else { return } // no card on screen (closed, or never shown)
            voiceNote = reason
            note(reason)
            if ["signed_out", "unauthorized"].contains(error) { offersSignIn = true } // the card's Sign in opens Settings > Account
            return
        }
        if let text = chunk.text { SpeechOutput.shared.words(text, key: chunk.key) }
        if let audio = chunk.audio { SpeechOutput.shared.play(audio, rate: chunk.rate, key: chunk.key) }
    }

    /// A push-to-talk take: "别说话了" switches spoken feedback and "退出" ends voice instead of reaching the task; the check
    /// is a pattern on the service, no model, so the take is not held up. `settled`: the take's early action has been told its final text.
    func deliverPushToTalk(_ heard: String, point: [String: Any]? = nil, after settled: @escaping @MainActor () async -> Void = {}) {
        let generation = voice.generation
        let previous = voice.delivery
        voice.delivery = Task {
            await previous?.value
            await settled()
            let verdict = await client.intent(heard, commandsOnly: true, timeout: 1)
            guard voice.generation == generation else { return } // an exit came first (HUDModel+Exit.swift)
            if let exit = verdict?.exit { exitVoice(quitApp: exit == "app"); return }
            if let on = verdict?.feedback { setVoiceFeedback(on); return }
            if verdict?.onlyEcho == true { listeningLanguage = String(ui: "Not for me: \(heard)"); return }
            submit(verdict?.text ?? heard, point: point, voice: true) // the service cut the computer's own words out of the take
        }
    }

    /// The command bar's speaker button.
    func toggleVoiceFeedback() { setVoiceFeedback(!settings.speakReplies) }

    func setVoiceFeedback(_ on: Bool) {
        settings.speakReplies = on // AppSettings stops any speech when it goes off
        if !on { voiceNote = nil } // the reason is for voice feedback only
        listeningLanguage = on ? String(ui: "Voice feedback on") : String(ui: "Voice feedback off")
    }
}
