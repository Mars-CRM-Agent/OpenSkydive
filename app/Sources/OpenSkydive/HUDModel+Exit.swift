// "退出" / "不用了" / "stop" / "never mind" said to the command bar (founder 2026-12-24: saying 退出 did nothing). The
// service answers it from a word list, never a model (src/agent/exitcmd.js), as `exit` on POST /agent/intent or as
// an "exit" dispatch over realtime audio. Here it ends everything the bar's voice started: the take and voice mode
// (the microphone), the task (and with it the live video and the planner's voice session on the service), spoken
// feedback, takes still waiting for their check, and the bar itself. "Quit OpenSkydive" quits the app.
import Foundation

extension HUDModel {
    /// Ends voice, the bar's task and its speech, and collapses the bar (`quitApp`: quits OpenSkydive instead).
    func exitVoice(quitApp: Bool) {
        NSLog("OpenSkydive: voice exit (\(quitApp ? "app" : "voice"))")
        SpeechOutput.shared.note("voice exit \(quitApp ? "app" : "voice")") // OPENSKYDIVE_SPEECH_LOG, for scripted checks
        voice.generation += 1 // a take checked before this one is never sent after it
        voice.delivery?.cancel()
        voice.delivery = nil
        SpeechOutput.shared.stop()
        refuseConsent("stopped") // one that opened while this take was being checked
        stopRun()
        endVoice(send: false)
        voice.speech.stop() // a push-to-talk take that already ended its own listening
        text = ""
        listeningLanguage = ""
        dismissOutput()
        onExitVoice?(quitApp)
    }

    /// Asks the service's word list about a text the bar shows (milliseconds, no model): one judged an exit is sent
    /// after a short quiet instead of the full pause (SpeechInput+ExitHold.swift).
    func probeExit(_ shown: String) {
        guard !shown.isEmpty, shown.count <= 24, shown != SpeechInput.speaking else { return } // exit phrases are short
        Task {
            let exit = await client.intent(shown, probe: true, timeout: 1)?.exit != nil
            voice.speech.exitJudged(shown, exit: exit)
        }
    }

    /// While an earlier take is still being checked (a slow intent model), a new take is checked for an exit on its
    /// own at once, so "退出" never waits behind it. The pattern check takes milliseconds and needs no model.
    func exitFirst(_ heard: String) {
        guard voice.checking > 0 else { return }
        let generation = voice.generation
        Task {
            guard let exit = await client.intent(heard, commandsOnly: true, timeout: 1)?.exit,
                  voice.generation == generation else { return }
            exitVoice(quitApp: exit == "app")
        }
    }
}
