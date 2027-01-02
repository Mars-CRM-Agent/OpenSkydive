// Voice input for the command bar. Voice mode (the mic button, a voice-key tap, listen-on-open) stays
// on until the user stops it: each take ends after a pause, the next one starts at once, and the take
// is sent only if the service says it is meant for the agent (POST /agent/intent), so talk with
// other people and filler words are left out. A voice-key hold is push-to-talk: one take, never left out.
// Every take is corrected with the user's fixed vocabulary fixes as it is heard and, with "Rewrite"
// on, sent as the service's rewrite (recognition errors fixed, fillers dropped) from the same call.
// Listening runs beside the run phase: a running task keeps receiving events while the user speaks,
// and a take is sent like typed text (a steer while a run is going, a follow-up after it ends).
import Foundation
import CoreGraphics

/// Voice-mode state the model keeps beside its published fields.
@MainActor
final class VoiceSession {
    let speech = SpeechInput()
    /// Voice mode: a new take follows each one until the user stops.
    var continuous = false
    /// Takes are checked with the service before they are sent (voice mode, not push-to-talk).
    var checksIntent = false
    var takeStarted = Date()
    /// When the words being said began, by the first partial of an engine that has them (payment answers).
    var speechBegan: Date?
    /// When the microphone heard sound (payment answers).
    var sounds = SpokenSounds()
    /// Listening was opened only to hear the answer to a payment question.
    var openedForConsent = false
    /// Takes in a row that ended empty within a moment of starting: a recognizer that cannot run.
    var quickEmptyTakes = 0
    /// The last take being checked; the next one waits for it, so takes are sent in the order spoken.
    var delivery: Task<Void, Never>?
    /// The vocabulary of the take in progress, also given to the rewrite.
    var vocabulary: [String] = []
    /// Realtime audio: the service sends what it hears to the agent, so takes are never delivered here.
    var direct = false
    /// "Open <app>" at the head of a take starts while the user still speaks (EarlyVoice.swift).
    let early = EarlyVoice()
    /// Bumped by an exit (HUDModel+Exit.swift): a take checked before it is never sent after it.
    var generation = 0
    /// Takes whose check is still in flight: a take heard meanwhile is checked for an exit at once.
    var checking = 0
    /// Installed local model id used as a session fallback when Apple speech hears audio but produces no text (issue #136).
    var fallbackLocal: String?
    /// The next voice mode was started by the app itself (VoiceOnLaunch): realtime audio then opens Gemini Live only
    /// on speech. Read and cleared when voice mode starts, so a later voice-key take does not wait.
    var startsUnasked = false
    /// This voice mode was started by the app itself; it stops after a quiet spell (HUDModel+IdleStop).
    var waitsForSpeech = false
    var idleWatch: Task<Void, Never>?
}

extension HUDModel {
    /// The user typed in the field while voice mode listens: typing takes over, voice mode ends and what is in
    /// the field (a take heard so far plus the keystroke) stays to be edited and sent.
    func typed(_ value: String) {
        if isListening, value != text { endVoice(send: false) }
        text = value
    }

    /// The mic button, a voice-key tap and listen-on-open: starts voice mode, or ends it and sends what was heard.
    func toggleListening() {
        isListening ? endVoice(send: true) : startVoice(continuous: true)
    }

    /// `continuous` false is push-to-talk (a voice-key hold): one take, sent without the intent check.
    func startVoice(continuous: Bool) {
        guard !isListening else { return }
        SpeechOutput.shared.stop()
        voice.continuous = continuous
        voice.checksIntent = continuous
        voice.waitsForSpeech = voice.startsUnasked && continuous
        voice.startsUnasked = false
        if voice.waitsForSpeech { watchUnaskedVoice() }
        voice.quickEmptyTakes = 0
        voice.fallbackLocal = nil
        offersVoiceSettings = false
        isListening = true
        listeningLanguage = languageLine
        if case .local(let id, _) = engine, settings.speechEngine != LiveAudio.engine {
            listeningLocalModel = LocalVoiceModels.shared.model(id)?.displayName ?? id
        }
        listen()
    }

    /// Ends voice mode. `send` delivers the take in progress (stop button, voice key); Esc discards it.
    func endVoice(send: Bool) {
        let pushToTalk = !voice.continuous
        voice.continuous = false
        guard isListening else { return }
        // A take that has heard nothing yet is dropped: finishing it only earns a "no audio" error. A push-to-talk
        // take on Mars Voice is finished anyway: its text comes after the speech (the service opens the dictation
        // when it hears speech), and a take without speech ends there with no text and no error.
        var marsHold = false
        if pushToTalk, case .mars = engine { marsHold = true }
        if send, marsHold || (pushToTalk && voice.speech.hadSilentSpeech) || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { voice.speech.finishNow(); return }
        if !send { voice.early.drop(client: client) }
        voice.speech.stop()
        voice.fallbackLocal = nil
        isListening = false
        pointMarks.end()
    }

    private var languageLine: String {
        if settings.speechEngine == LiveAudio.engine { return String(ui: "Listening · Realtime audio · Gemini Live") }
        if case .doubao = engine { return String(ui: "Listening · Doubao (Volcengine)") }
        if case .mars = engine { return String(ui: "Listening · Mars Voice · cloud") }
        if case .local(let id, _) = engine {
            return String(ui: "Listening · \(LocalVoiceModels.shared.model(id)?.displayName ?? id) · on this computer")
        }
        let locale = SpeechLanguage.locale(for: settings.speechLanguage)
        return locale.map { String(ui: "Listening in \(SpeechLanguage.displayName($0)) · on this Mac") } ?? ""
    }

    /// Realtime audio is the command bar's own (onboarding listens with SpeechEngine.preferred, which never picks it).
    private var engine: SpeechEngine {
        if let id = voice.fallbackLocal { return .local(model: id, port: settings.servicePort) }
        if settings.speechEngine == LiveAudio.engine {
            return .live(port: settings.servicePort, pushToTalk: !voice.continuous, waitsForSpeech: voice.waitsForSpeech, context: pointer?.json) { [weak self] in self?.liveEvent($0) }
        }
        return .preferred(settings)
    }
}

extension SpeechEngine {
    /// Doubao when it is chosen and has credentials, Mars Voice when chosen and included in the account, a local
    /// model when it is chosen and installed (or the
    /// list is not read yet: the service then says what is wrong); otherwise Apple's recognizer on this
    /// Mac, so a choice that cannot run still listens instead of failing. The command bar and onboarding share it.
    @MainActor static func preferred(_ settings: AppSettings) -> SpeechEngine {
        if let id = LocalVoiceModels.modelID(engine: settings.speechEngine),
           LocalVoiceModels.shared.list == nil || LocalVoiceModels.shared.model(id)?.installed == true {
            return .local(model: id, port: settings.servicePort)
        }
        if settings.speechEngine == "doubao", let credentials = DoubaoASR.credentials(appID: settings.doubaoAppID) {
            return .doubao(credentials)
        }
        // Mars Voice while the account includes it; signed out or after the plan, Apple below.
        if settings.speechEngine == MarsVoice.engine, MarsVoice.shared.available {
            return .mars(port: settings.servicePort, locale: SpeechLanguage.locale(for: settings.speechLanguage) ?? Locale(identifier: "en-US"))
        }
        return .apple(SpeechLanguage.locale(for: settings.speechLanguage) ?? Locale(identifier: "en-US"))
    }
}

extension HUDModel {
    private func listen() {
        capturePointer()
        pointMarks.begin()
        text = ""
        voice.takeStarted = Date()
        voice.speechBegan = nil
        voice.direct = settings.speechEngine == LiveAudio.engine
        voice.vocabulary = Vocabulary.collect(extra: settings.vocabulary)
        voice.early.newTake()
        let fixes = settings.vocabulary, early = !voice.direct
        voice.speech.start(
            engine: engine,
            vocabulary: voice.vocabulary,
            continuous: voice.continuous,
            pause: settings.voicePause,
            onPartial: { [weak self] in
                guard let self else { return }
                text = SpeechScript.normalize(Vocabulary.correct($0, extra: fixes)); fieldHeard = !text.isEmpty
                if voice.speechBegan == nil, !$0.isEmpty { voice.speechBegan = Date() }
                guard consent == nil else { return } // an answer to a payment question starts and corrects nothing
                SpeechOutput.shared.bargeIn($0) // the user talks over spoken feedback: it stops at once
                if early { voice.early.heard(text, client: client) } // the service leaves out its own voice (early.js)
                pointMarks.heardSoFar(text)
                if voice.continuous { probeExit($0) } // exit words alone are sent after a short quiet (HUDModel+Exit.swift)
            },
            onUtterance: { [weak self] in self?.utteranceHeard($0) },
            onLevel: { [weak self] in self?.voice.sounds.hear($0); self?.push(level: $0) },
            // A model list not read yet (the first take after launch) arms it too: voiceHeardNoWords decides then.
            watchesNoWords: NoWordsHint.on || (voice.continuous && (LocalVoiceModels.shared.list == nil || installedVoiceModel != nil)),
            onNoWords: { [weak self] in self?.voiceHeardNoWords() },
            onEnd: { [weak self] final, error in self?.takeEnded(final, error: error) })
    }

    /// The installed local model a voice-mode take switches to when Apple speech hears sound but no words.
    private var installedVoiceModel: LocalVoiceModel? {
        LocalVoiceModels.shared.installed.sorted { ($0.recommended ?? false) && !($1.recommended ?? false) }.first
    }

    /// Apple speech heard speech-level audio for several seconds with no text (issue #136): fall back only to an
    /// already installed local model (never upload to cloud or auto-download), else guide to Settings > Voice.
    private func voiceHeardNoWords() {
        if let model = installedVoiceModel, voice.continuous {
            voice.fallbackLocal = model.id
            listeningLanguage = String(ui: "\(model.shortName) now · say again")
            NSLog("OpenSkydive: Apple speech produced no words; falling back to local:\(model.id)")
            listen()
            return
        }
        // The hint switched off (OPENSKYDIVE_VOICE_NO_WORDS_HINT=0): keep listening, as before issue #136.
        if !NoWordsHint.on { listen(); return }
        isListening = false
        pointMarks.end()
        voice.continuous = false
        voice.fallbackLocal = nil
        text = ""
        offersVoiceSettings = true
        voiceFailed(String(ui: "The microphone hears you, but Apple speech produced no text. Try a local model."))
    }

    /// A finished utterance in continuous mode (the recognizer's segments joined until the speaker pauses,
    /// SpeechInput+Pause.swift): deliver while the mic stays live.
    private func utteranceHeard(_ raw: String) {
        let heard = SpeechScript.normalize(Vocabulary.correct(raw, extra: settings.vocabulary)).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !heard.isEmpty else { return }
        capturePointer()
        voice.quickEmptyTakes = 0
        let (send, point) = pointMarks.finish(heard)
        if send { deliver(heard, point: point) } else { keepMarkCommand() }
    }

    /// A bare "标注一下" or "关闭标注" is the bar's own (PointMarks): it is not sent, and its early action is dropped.
    private func keepMarkCommand() {
        voice.early.drop(client: client)
        voice.early.newTake()
    }

    private func takeEnded(_ final: String?, error: String?) {
        let heard = SpeechScript.normalize(Vocabulary.correct(final ?? "", extra: settings.vocabulary)).trimmingCharacters(in: .whitespacesAndNewlines)
        let age = Date().timeIntervalSince(voice.takeStarted)
        voice.quickEmptyTakes = heard.isEmpty && age < 1.5 ? voice.quickEmptyTakes + 1 : 0
        let (send, point) = pointMarks.finish(heard)
        if send, !voice.direct { deliver(heard, point: point) } else if !heard.isEmpty, !send { keepMarkCommand() }
        // A dropped connection after a while is retried; one that fails at once ends voice mode.
        let recoverable = error == nil ? voice.quickEmptyTakes < 3 : age > 5
        if voice.continuous, recoverable {
            listen()
            return
        }
        isListening = false
        pointMarks.end()
        voice.continuous = false
        text = ""
        if let error { voiceFailed(error) } else if voice.quickEmptyTakes >= 3 { voiceFailed(String(ui: "Voice input keeps stopping")) }
    }

    /// In voice mode the service first says whether the take is meant for the agent; push-to-talk is
    /// always sent. With Rewrite on, both send the rewrite from that call (push-to-talk waits at most 3 s).
    private func deliver(_ heard: String, point: [String: Any]? = nil) {
        if consentHeard(heard) { return }
        voice.speechBegan = nil
        NSLog("OpenSkydive: voice take heard: \(heard)")
        SpeechOutput.shared.note("take heard \(heard) (speaking \(SpeechOutput.shared.isSpeaking))")
        // Engines without partial results (Mars Voice) interrupt here, when the user's words arrive whole.
        SpeechOutput.shared.bargeIn(heard)
        let rewrite = settings.voiceRewrite, vocabulary = voice.vocabulary
        let spoken = SpeechOutput.shared.recentLines, quiet = SpeechOutput.shared.quietMs(at: voice.speech.wordsOnset)
        if let quiet { SpeechOutput.shared.note("take quiet \(quiet) ms") }
        let settled = voice.early.settle(heard, client: client)
        let generation = voice.generation
        exitFirst(heard)
        guard voice.checksIntent else {
            guard rewrite else { deliverPushToTalk(heard, point: point, after: settled); return }
            listeningLanguage = String(ui: "Rewriting: \(heard)")
            let previous = voice.delivery
            voice.delivery = Task {
                await previous?.value
                await settled()
                let verdict = await client.intent(heard, rewrite: true, vocabulary: vocabulary, spoken: spoken, quietMs: quiet, ptt: true, timeout: 3)
                guard voice.generation == generation else { return }
                if let exit = verdict?.exit { exitVoice(quitApp: exit == "app"); return }
                if let on = verdict?.feedback { setVoiceFeedback(on); return }
                if verdict?.onlyEcho == true { listeningLanguage = String(ui: "Not for me: \(heard)"); return }
                submit(SpeechScript.normalize(verdict?.text ?? heard), point: point, voice: true)
            }
            return
        }
        listeningLanguage = String(ui: "Checking: \(heard)")
        let previous = voice.delivery
        voice.checking += 1
        voice.delivery = Task {
            defer { voice.checking -= 1 }
            await previous?.value
            await settled()
            var verdict = await client.intent(heard, rewrite: rewrite, vocabulary: vocabulary, spoken: spoken, quietMs: quiet)
            // The service restarts with the app: wait for it rather than send a take nobody checked.
            var waited = 0
            while verdict == nil, waited < 20 {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                waited += 1
                verdict = await client.intent(heard, rewrite: rewrite, vocabulary: vocabulary, spoken: spoken, quietMs: quiet)
            }
            guard voice.generation == generation else { return } // an exit came first
            if let exit = verdict?.exit { exitVoice(quitApp: exit == "app"); return }
            if let on = verdict?.feedback { setVoiceFeedback(on); return }
            SpeechOutput.shared.note("take verdict \(verdict?.instruction ?? true) \(verdict?.reason ?? "")")
            if verdict?.instruction == false {
                listeningLanguage = String(ui: "Not for me: \(heard)")
                NSLog("OpenSkydive: voice take left out (\(verdict?.reason ?? ""))")
                return
            }
            let sent = SpeechScript.normalize(verdict?.text ?? heard)
            listeningLanguage = String(ui: "Sent: \(sent)")
            if sent != heard { NSLog("OpenSkydive: voice take rewritten: \(heard) -> \(sent)") }
            submit(sent, point: point, voice: true)
        }
    }

    /// A voice error never ends a running task: it only shows in the activity line.
    private func voiceFailed(_ message: String) {
        if phase != .running { phase = .failed(message) }
        activity = message
    }

    private func push(level: CGFloat) {
        levels = Array(levels.dropFirst()) + [max(0.12, min(1, level))]
    }
}
