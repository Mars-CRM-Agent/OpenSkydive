// Voice input. Engines behind one StreamingRecognizer contract: Apple on this Mac (AppleASR: SpeechAnalyzer
// dictation on macOS 26+, streaming, with the user's vocabulary; LegacyASR: SFSpeechRecognizer before that),
// Doubao streaming ASR on Volcengine (DoubaoASR, cloud), a local model the service runs (LocalASR), or Mars Voice,
// the account's cloud model the service relays (LocalASR "mars", MarsVoice). In continuous mode the microphone stays
// open and the recognizer's utterances are joined until the speaker pauses (SpeechInput+Pause.swift, issue #49);
// LegacyASR takes end at that pause, a single take at 1.6 s. A silent take recycles after 45 s; Mars Voice sends
// nothing upstream until it hears speech (src/voice/gate.js). A take whose microphone delivers nothing for 3 s ends
// with an error and voice mode starts the next one. Realtime audio (LiveAudio) sends the microphone to the agent
// itself: its stream stays open through silence, and it delivers no utterances.
import AVFoundation
import Speech

enum SpeechEngine {
    case apple(Locale)
    case doubao(DoubaoASR.Credentials)
    /// A local model (src/voice), streamed to the service on this port.
    case local(model: String, port: Int)
    /// Mars Voice (MarsVoice): streamed to the service like a local model, which relays it to the account server.
    case mars(port: Int, locale: Locale)
    /// Realtime audio (LiveAudio): raw audio to the executing agent; `onEvent` says what the service did with it.
    case live(port: Int, pushToTalk: Bool, waitsForSpeech: Bool, context: [String: Any]?, onEvent: (LiveAudioEvent) -> Void)
}

@MainActor
final class SpeechInput {
    private let engine = AVAudioEngine()
    private var tapInstalled = false
    private var recognizer: StreamingRecognizer?
    private var latest = ""
    private var committed: [String] = []
    private var streamingUtterances = false
    /// Realtime audio: no recycle of a silent take, and more time for the last words after finishNow.
    private var keepsOpen = false
    /// Continuous mode (all but realtime audio): segments are joined into utterances here, at pauses.
    private(set) var joinsSegments = false
    /// The recognizer ends utterances at its own endpoint (Doubao, local models, Mars Voice), so `cut` is not needed.
    private var endpointed = false
    /// Seconds of quiet after a finished sentence that deliver the joined segments (VoicePause).
    private var basePause = VoicePause.standard
    var sound = SoundGate()
    private(set) var wordsOnset = Date.distantPast // when the latest new words' sound began (echo-reply timing)
    private var silentWatch = SilentSpeechWatch()
    var exitHold = ExitHold() // SpeechInput+ExitHold.swift
    private var segment = ""
    /// When the recognizer last reported new words: a pause is measured from here, not from a finalization.
    private var lastWords = Date()
    private var serverEnded: Date? // Mars Voice's own speech end (VoicePause.serverHang)
    private var cutSent = false
    private var lastChange = Date()
    private var lastActivity = Date()
    /// When the microphone last delivered a buffer (nil: no microphone, e.g. a scripted take).
    private var lastAudio: Date?
    var startedAt: Date? // start() until the first microphone buffer is logged (listening start latency)
    private var feed: FeedSwitch? // a scripted recording playing into this take
    private var generation = 0
    private var silenceTimer: Timer?
    private var finalTimer: Timer?
    private var onEnd: ((String?, String?) -> Void)?
    private var onNoWords: (() -> Void)?
    private var finishing = false
    private var userCanceled = false
    private var flush: () -> Void = {}

    var hadSilentSpeech: Bool { silentWatch.hadSpeech() }

    func start(engine choice: SpeechEngine, vocabulary: [String] = [], continuous: Bool = false, pause: TimeInterval = VoicePause.standard,
               onPartial: @escaping (String) -> Void, onUtterance: @escaping (String) -> Void = { _ in },
               onLevel: @escaping (CGFloat) -> Void, watchesNoWords: Bool = true, onNoWords: @escaping () -> Void = {}, onEnd: @escaping (String?, String?) -> Void) {
        self.onEnd = onEnd
        self.onNoWords = onNoWords
        finishing = false
        userCanceled = false
        latest = ""
        committed = []
        streamingUtterances = false
        joinsSegments = false
        endpointed = false
        basePause = continuous ? VoicePause.clamp(pause) : 1.6 // a single take (push-to-talk, onboarding) keeps 1.6 s
        sound = SoundGate(); wordsOnset = .distantPast
        exitHold.reset()
        silentWatch.reset(enabled: false)
        keepsOpen = false
        segment = ""; serverEnded = nil
        cutSent = false
        lastChange = Date(); lastActivity = Date()
        lastAudio = nil; startedAt = Date()
        generation += 1
        let take = generation
        // Recognizer callbacks come from background queues; each hops to the main actor for this take only.
        func onMain(_ body: @escaping @MainActor (SpeechInput) -> Void) -> () -> Void {
            { [weak self] in
                Task { @MainActor in
                    guard let self, take == self.generation else { return }
                    body(self)
                }
            }
        }
        let partial: (String) -> Void = { text in onMain { $0.heard(partial: SpeechScript.normalize(text), onPartial: onPartial) }() }
        let utterance: (String) -> Void = { text in onMain { $0.heard(utterance: SpeechScript.normalize(text), onPartial: onPartial, onUtterance: onUtterance) }() }
        let finished = onMain { $0.end(error: nil) }
        flush = { [weak self] in self?.flushSegments(onPartial: onPartial, onUtterance: onUtterance) }
        let failed: (String) -> Void = { message in onMain { $0.end(error: message) }() }
        let level: (CGFloat) -> Void = { value in
            DispatchQueue.main.async { onLevel(value) }
            onMain { $0.sound.hear(value); $0.silentWatch.hear(value) }()
        }
        Task {
            // Only Apple needs Speech Recognition; Doubao and local models only need the microphone.
            var isApple = false
            if case .apple = choice { isApple = true }
            guard await Self.authorized(speech: isApple) else {
                end(error: String(ui: "Allow Microphone and Speech Recognition in Settings to talk to OpenSkydive"))
                return
            }
            guard take == generation else { return } // stopped while macOS asked for access
            switch choice {
            case .doubao(let credentials):
                recognizer = DoubaoASR(credentials: credentials, hotwords: vocabulary, onPartial: partial,
                                       onUtterance: utterance, onFinished: finished, onError: failed)
                joinsSegments = continuous
                endpointed = true
            case .local(let model, let port):
                recognizer = LocalASR(model: model, port: port, query: ["phrases": vocabulary.joined(separator: ",")], onPartial: partial, onUtterance: utterance,
                                      onFinished: finished, onError: failed)
                joinsSegments = continuous
                endpointed = true
            case .mars(let port, let locale):
                recognizer = LocalASR(model: MarsVoice.engine, port: port, label: String(ui: "Mars Voice"),
                                      query: ["locale": locale.identifier(.bcp47), "phrases": vocabulary.joined(separator: ","),
                                              "fallback": AppSettings.shared.voiceFallback ? "auto" : "off",
                                              "prefer": AppSettings.shared.voiceFallback && AppSettings.shared.voiceLocalFirst ? "local" : "cloud"],
                                      onPartial: partial, onUtterance: utterance, onFinished: finished, onError: failed)
                (recognizer as? LocalASR)?.onEndpoint = onMain { $0.serverEnded = Date().addingTimeInterval(-VoicePause.serverHang) }
                joinsSegments = continuous
                endpointed = true
            case .live(let port, let pushToTalk, let waitsForSpeech, let context, let onEvent):
                recognizer = LiveAudioInput(port: port, pushToTalk: pushToTalk, waitsForSpeech: waitsForSpeech, context: context, onPartial: partial,
                                            onEvent: { e in onMain { _ in onEvent(e) }() }, onFinished: finished, onError: failed)
                streamingUtterances = true
                keepsOpen = true
            case .apple(let locale):
                if #available(macOS 26, *), let dictation = await AppleASR.supportedLocale(for: locale) {
                    guard take == generation else { return }
                    recognizer = AppleASR(locale: dictation, vocabulary: vocabulary, onPartial: partial,
                                          onUtterance: utterance, onFinished: finished, onError: failed)
                    joinsSegments = continuous
                    silentWatch.reset(enabled: watchesNoWords)
                } else if let legacy = LegacyASR(locale: locale, vocabulary: vocabulary, onPartial: partial,
                                                 onUtterance: utterance, onFinished: finished) {
                    recognizer = legacy
                    silentWatch.reset(enabled: watchesNoWords)
                } else {
                    end(error: String(ui: "Speech recognition is unavailable"))
                    return
                }
            }
            guard let recognizer else { return }
            let sink: (AVAudioPCMBuffer) -> Void = { recognizer.append($0) }
            if let scripted = Self.scripted {
                // Scripted end-to-end check: each take plays the next recording into the same pipeline instead
                // of the microphone (OPENSKYDIVE_VOICE_FILE, paths joined by ":"); later takes hear nothing.
                // The scripted take drives the level meter too, so a recording shows the voice waveform.
                let metered: (AVAudioPCMBuffer) -> Void = { buffer in
                    sink(buffer)
                    level(Self.rms(buffer))
                }
                startSilenceTimer()
                let playing = FeedSwitch(); feed = playing
                if take <= scripted.count { Self.feed(file: URL(fileURLWithPath: scripted[take - 1]), into: metered, playing: playing) }
                return
            }
            guard AVCaptureDevice.default(for: .audio) != nil else {
                end(error: String(ui: "No microphone is available on this Mac"))
                return
            }
            let input = Self.echoCancelled(engine, EchoRoute.wanted(live: keepsOpen, on: engine.inputNode.isVoiceProcessingEnabled), agc: keepsOpen) // the computer's voice must not come back (EchoRoute)
            let hwFormat = input.inputFormat(forBus: 0)
            let format = input.outputFormat(forBus: 0)
            guard hwFormat.sampleRate > 0, hwFormat.channelCount > 0,
                  format.sampleRate > 0, format.channelCount > 0 else {
                end(error: String(ui: "No microphone is available on this Mac"))
                return
            }
            if tapInstalled { input.removeTap(onBus: 0); tapInstalled = false }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { tapped, _ in
                let buffer = InputChannels.loudest(tapped); sink(buffer) // a mic on input 2+ of an interface (#206)
                level(Self.rms(buffer))
                onMain { $0.lastAudio = Date(); $0.logFirstAudio() }()
            }
            tapInstalled = true
            lastAudio = Date()
            do {
                engine.prepare()
                try engine.start()
            } catch {
                end(error: String(ui: "Microphone could not start: \(error.localizedDescription)"))
                return
            }
            startSilenceTimer()
        }
    }

    /// Live text after the last finalized utterance (streaming), or all of the take so far.
    private func heard(partial: String, onPartial: (String) -> Void) {
        if !partial.isEmpty { silentWatch.noteWords() }
        // A partial emptied after a finalization is no new word: the pause still counts from the last one.
        if partial != segment, !partial.isEmpty { lastWords = Date(); wordsOnset = sound.burst; serverEnded = nil }
        segment = partial
        let display = streamingUtterances ? partial : Self.join(committed + (partial.isEmpty ? [] : [partial]))
        guard display != latest else { return }
        latest = display
        lastChange = Date(); lastActivity = Date()
        cutSent = false
        onPartial(display)
    }

    private func heard(utterance: String, onPartial: (String) -> Void, onUtterance: (String) -> Void) {
        if !utterance.isEmpty { silentWatch.noteWords(); wordsOnset = sound.burst }
        lastActivity = Date()
        cutSent = false
        if streamingUtterances {
            latest = ""; onPartial(""); onUtterance(utterance)
        } else {
            // No words before it (Mars Voice, an offline model's placeholder): the speech ended with the last sound.
            if endpointed, segment.isEmpty || segment == Self.speaking { lastWords = speechEnd(after: lastWords) }
            Self.logUtterance(utterance, held: committed.count, since: lastWords)
            segment = ""
            committed.append(utterance)
            latest = Self.join(committed)
            lastChange = Date()
            onPartial(latest)
        }
    }

    /// Delivers the joined segments as one utterance (joinsSegments) and starts the next one.
    private func flushSegments(onPartial: (String) -> Void, onUtterance: (String) -> Void) {
        let text = heardSoFar
        committed = []; segment = ""; latest = ""; serverEnded = nil; exitHold.reset()
        cutSent = false
        onPartial("")
        if !text.isEmpty { onUtterance(text) }
    }

    /// The joined segments and the live one, without the speaking placeholder.
    private var heardSoFar: String { Self.join(committed + (segment.isEmpty || segment == Self.speaking ? [] : [segment])) }

    private static let scripted = ProcessInfo.processInfo.environment["OPENSKYDIVE_VOICE_FILE"]?
        .split(separator: ":").map(String.init)
    static var hasAudioInput: Bool { scripted != nil || AVCaptureDevice.default(for: .audio) != nil }

    private func startSilenceTimer() {
        silenceTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                let quiet = Date().timeIntervalSince(self.lastChange)
                if let heard = self.lastAudio, Date().timeIntervalSince(heard) > 3 {
                    self.end(error: String(ui: "The microphone stopped sending audio"))
                } else if let elapsed = self.silentWatch.due() {
                    Self.logNoWords(elapsed)
                    self.endNoWords()
                } else if self.latest.isEmpty && !self.keepsOpen && Date().timeIntervalSince(self.lastActivity) > 45 {
                    self.finishNow()
                } else if self.joinsSegments {
                    guard !self.latest.isEmpty else { return }
                    let quiet = Date().timeIntervalSince(self.lastWords)
                    if quiet > 0.7, !self.cutSent {
                        self.cutSent = true
                        self.recognizer?.cut()
                    }
                    // Sound that goes on without new words for long (music, a noisy room) does not hold it forever.
                    let heard = self.sound.known ? Date().timeIntervalSince(self.sound.last) : quiet
                    let silent = self.serverEnded.map { Date().timeIntervalSince($0) } ?? (quiet > self.basePause + 6 ? quiet : heard)
                    if self.segment.isEmpty, self.exitHold.due(shown: self.latest, quiet: silent) {
                        Self.logExitSend(self.latest, quiet: silent)
                        self.flush()
                    } else if Self.deliversNow(segment: self.segment, quiet: silent, pause: self.basePause, endpointed: self.endpointed) {
                        Self.logSend(self.latest, quiet: silent, words: quiet)
                        self.flush()
                    }
                } else if !self.streamingUtterances, !self.latest.isEmpty, quiet > self.basePause {
                    self.finishNow()
                }
            }
        }
    }

    /// Ends the take and delivers what was heard. The recognizer gets up to 2 s to send its final text.
    func finishNow() {
        finishing = true
        guard let recognizer else { end(error: nil); return }
        guard finalTimer == nil else { return }
        silenceTimer?.invalidate()
        stopAudio()
        recognizer.finish()
        finalTimer = Timer.scheduledTimer(withTimeInterval: keepsOpen ? 4 : 2, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.end(error: nil) }
        }
    }

    /// Ends the take without delivering it.
    func stop() { userCanceled = true; onEnd = nil; onNoWords = nil; end(error: nil) }

    private func endNoWords() {
        let notify = onNoWords
        onEnd = nil; onNoWords = nil
        end(error: nil)
        notify?()
    }

    private func stopAudio() {
        feed?.stop(); feed = nil
        if engine.isRunning { engine.stop() }
        if tapInstalled {
            engine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
    }

    private func end(error: String?) {
        if let error { Self.note("take ended: \(error)") }; silenceTimer?.invalidate()
        silenceTimer = nil
        finalTimer?.invalidate()
        finalTimer = nil
        stopAudio()
        recognizer?.cancel()
        recognizer = nil
        lastAudio = nil
        // A start still waiting for access, and late callbacks of this take, see that it is over.
        generation += 1
        let callback = onEnd, notifyNoWords = onNoWords
        let wasFinishing = finishing, wasCanceled = userCanceled
        finishing = false; userCanceled = false
        onEnd = nil; onNoWords = nil
        let heard = joinsSegments ? heardSoFar : latest
        let silentEmpty = error == nil && !wasCanceled && wasFinishing && !joinsSegments && !keepsOpen && silentWatch.hadSpeech() && heard.isEmpty
        silentWatch.reset(enabled: false)
        if callback != nil, silentEmpty { notifyNoWords?(); return }
        callback?(error == nil ? heard : nil, error)
    }
}
