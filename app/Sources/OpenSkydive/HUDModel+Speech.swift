// Spoken feedback in the command bar (founder 2026-12-21): a task the user started or corrected by voice is answered
// by voice: an acknowledgement as it starts ("好的，正在打开相册"), a line when it moves to another app or stays quiet,
// and the result with what it cost (the card's own credit sentences). A typed task speaks only its result. The user
// talks over the voice to interrupt it (SpeechOutput.bargeIn), turns it off with the speaker button, Settings >
// Voice, or by saying "别说话了", and on again with "打开语音反馈". The words come from the service (narrate.js).
import Foundation

/// Which run's speech the bar wants: the conversation state beside HUDModel's published fields.
@MainActor
final class SpeechTurn {
    static let shared = SpeechTurn()
    /// The run in progress was started or last corrected by voice: its progress is spoken too.
    var byVoice = false
    /// The run whose result is spoken when its "final" speak event arrives.
    var resultRun: String?
}

extension HUDModel {
    /// A message goes out: by voice, the conversation is spoken; typed, a new task speaks only its result.
    func noteTurn(voice: Bool) {
        if voice { SpeechTurn.shared.byVoice = true } else if mode != .steer { SpeechTurn.shared.byVoice = false }
    }

    func speakEvent(_ run: String?, kind: String, text: String) {
        SpeechOutput.shared.note("event \(kind) \(run ?? "-")")
        guard settings.speakReplies else { SpeechOutput.shared.note("skip \(kind): voice feedback off"); return }
        let turn = SpeechTurn.shared
        if kind == "final" {
            guard let run, run == turn.resultRun else { SpeechOutput.shared.note("skip final: not this bar's result"); return }
            turn.resultRun = nil
            SpeechOutput.shared.say(text, kind: .result, preferredLanguage: settings.speechLanguage)
            return
        }
        // Realtime audio sends the microphone straight to the model, which would hear this voice as the user.
        guard turn.byVoice, phase == .running, mine(run), settings.speechEngine != LiveAudio.engine else {
            SpeechOutput.shared.note("skip \(kind): byVoice \(turn.byVoice) running \(phase == .running) mine \(mine(run))")
            return
        }
        SpeechOutput.shared.say(text, kind: SpeechOutput.Kind(rawValue: kind) ?? .progress, preferredLanguage: settings.speechLanguage)
    }

    /// The run ended here: its result is spoken unless corrections typed meanwhile start the next run at once.
    func resultToSpeak(_ run: String?, steersPending: Bool) {
        SpeechTurn.shared.resultRun = steersPending ? nil : run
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
        if on { SpeechOutput.shared.say(String(ui: "Voice feedback on"), kind: .result, preferredLanguage: settings.speechLanguage) }
    }
}
