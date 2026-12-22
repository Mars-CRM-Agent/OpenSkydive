// Voice input. Engines behind one StreamingRecognizer contract: Apple on this Mac (AppleASR: SpeechAnalyzer
// dictation on macOS 26+, streaming, with the user's vocabulary; LegacyASR: SFSpeechRecognizer before that),
// Doubao streaming ASR on Volcengine (DoubaoASR, cloud), a local model the service runs (LocalASR), or Mars Voice,
// the account's cloud model the service relays (LocalASR with model "mars", MarsVoice). In continuous mode with AppleASR, Doubao or a local model the
// microphone stays open across utterances, so nothing is lost to a restart. Doubao's server VAD delivers
// whole utterances. AppleASR finalizes segments at short pauses, even at a comma, so its segments are joined
// until a 1.2 s pause and then delivered as one utterance (a 0.7 s pause first asks it to finalize). Text that
// does not end a sentence (no 。？！.?!) waits for a 2.2 s pause instead: a speaker thinking mid-instruction
// is not cut off, and the service still joins a take that was (intent.js).
// Otherwise a take ends after a 1.6 s pause. A silent take recycles after 45 s so neither recognizer
// nor socket times out; on Mars Voice the service sends nothing upstream until it hears speech (src/voice/gate.js).
// A take whose microphone delivers nothing for 3 s (an input device that went away, a route change on Bluetooth
// headphones) ends with an error, which closes its socket; voice mode starts the next take on a fresh engine.
// Realtime audio (LiveAudio) sends the microphone to the agent itself: its stream stays
// open through silence (the Live session keeps up), and it delivers no utterances.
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
    case live(port: Int, pushToTalk: Bool, context: [String: Any]?, onEvent: (LiveAudioEvent) -> Void)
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
    /// AppleASR in continuous mode: segments are joined into utterances here, at pauses.
    private var joinsSegments = false
    /// The live text of the segment in progress (joinsSegments), empty once it is finalized.
    private var segment = ""
    /// When the recognizer last reported new words: a pause is measured from here, not from a finalization.
    private var lastWords = Date()
    private var cutSent = false
    private var lastChange = Date()
    private var lastActivity = Date()
    /// When the microphone last delivered a buffer (nil: no microphone, e.g. a scripted take).
    private var lastAudio: Date?
    private var generation = 0
    private var silenceTimer: Timer?
    private var finalTimer: Timer?
    private var onEnd: ((String?, String?) -> Void)?
    private var flush: () -> Void = {}

    func start(engine choice: SpeechEngine, vocabulary: [String] = [], continuous: Bool = false,
               onPartial: @escaping (String) -> Void, onUtterance: @escaping (String) -> Void = { _ in },
               onLevel: @escaping (CGFloat) -> Void, onEnd: @escaping (String?, String?) -> Void) {
        self.onEnd = onEnd
        latest = ""
        committed = []
        streamingUtterances = false
        joinsSegments = false
        keepsOpen = false
        segment = ""
        cutSent = false
        lastChange = Date()
        lastActivity = Date()
        lastAudio = nil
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
        let partial: (String) -> Void = { text in onMain { $0.heard(partial: text, onPartial: onPartial) }() }
        let utterance: (String) -> Void = { text in onMain { $0.heard(utterance: text, onPartial: onPartial, onUtterance: onUtterance) }() }
        let finished = onMain { $0.end(error: nil) }
        flush = { [weak self] in self?.flushSegments(onPartial: onPartial, onUtterance: onUtterance) }
        let failed: (String) -> Void = { message in onMain { $0.end(error: message) }() }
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
                streamingUtterances = continuous
            case .local(let model, let port):
                recognizer = LocalASR(model: model, port: port, query: ["phrases": vocabulary.joined(separator: ",")], onPartial: partial, onUtterance: utterance,
                                      onFinished: finished, onError: failed)
                streamingUtterances = continuous
            case .mars(let port, let locale):
                recognizer = LocalASR(model: MarsVoice.engine, port: port, label: String(ui: "Mars Voice"),
                                      query: ["locale": locale.identifier(.bcp47), "phrases": vocabulary.joined(separator: ","),
                                              "fallback": AppSettings.shared.voiceFallback ? "auto" : "off",
                                              "prefer": AppSettings.shared.voiceFallback && AppSettings.shared.voiceLocalFirst ? "local" : "cloud"],
                                      onPartial: partial, onUtterance: utterance, onFinished: finished, onError: failed)
                streamingUtterances = continuous
            case .live(let port, let pushToTalk, let context, let onEvent):
                recognizer = LiveAudioInput(port: port, pushToTalk: pushToTalk, context: context, onPartial: partial,
                                            onEvent: { e in onMain { _ in onEvent(e) }() }, onFinished: finished, onError: failed)
                streamingUtterances = true
                keepsOpen = true
            case .apple(let locale):
                if #available(macOS 26, *), let dictation = await AppleASR.supportedLocale(for: locale) {
                    guard take == generation else { return }
                    recognizer = AppleASR(locale: dictation, vocabulary: vocabulary, onPartial: partial,
                                          onUtterance: utterance, onFinished: finished, onError: failed)
                    joinsSegments = continuous
                } else if let legacy = LegacyASR(locale: locale, vocabulary: vocabulary, onPartial: partial,
                                                 onUtterance: utterance, onFinished: finished) {
                    recognizer = legacy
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
                    let level = Self.rms(buffer)
                    DispatchQueue.main.async { onLevel(level) }
                }
                startSilenceTimer()
                if take <= scripted.count { Self.feed(file: URL(fileURLWithPath: scripted[take - 1]), into: metered) }
                return
            }
            guard AVCaptureDevice.default(for: .audio) != nil else {
                end(error: String(ui: "No microphone is available on this Mac"))
                return
            }
            let input = engine.inputNode
            let hwFormat = input.inputFormat(forBus: 0)
            let format = input.outputFormat(forBus: 0)
            guard hwFormat.sampleRate > 0, hwFormat.channelCount > 0,
                  format.sampleRate > 0, format.channelCount > 0 else {
                end(error: String(ui: "No microphone is available on this Mac"))
                return
            }
            if tapInstalled { input.removeTap(onBus: 0); tapInstalled = false }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                sink(buffer)
                let level = Self.rms(buffer)
                DispatchQueue.main.async { onLevel(level) }
                onMain { $0.lastAudio = Date() }()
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
        if partial != segment { lastWords = Date() }
        segment = partial
        let display = streamingUtterances ? partial : Self.join(committed + (partial.isEmpty ? [] : [partial]))
        guard display != latest else { return }
        latest = display
        lastChange = Date()
        lastActivity = Date()
        cutSent = false
        onPartial(display)
    }

    private func heard(utterance: String, onPartial: (String) -> Void, onUtterance: (String) -> Void) {
        lastActivity = Date()
        cutSent = false
        if streamingUtterances {
            latest = ""
            onPartial("")
            onUtterance(utterance)
        } else {
            segment = ""
            committed.append(utterance)
            latest = Self.join(committed)
            lastChange = Date()
            onPartial(latest)
        }
    }

    /// Delivers the joined segments as one utterance (joinsSegments) and starts the next one.
    private func flushSegments(onPartial: (String) -> Void, onUtterance: (String) -> Void) {
        let text = Self.join(committed + (segment.isEmpty ? [] : [segment]))
        committed = []
        segment = ""
        latest = ""
        cutSent = false
        onPartial("")
        if !text.isEmpty { onUtterance(text) }
    }

    /// Joins segments: a space between two Latin words or numbers, nothing between Chinese ones.
    static func join(_ parts: [String]) -> String {
        parts.reduce("") { acc, next in
            guard let a = acc.last, let b = next.first else { return acc + next }
            let latin: (Character) -> Bool = { $0.isASCII && ($0.isLetter || $0.isNumber || ",.?!;:".contains($0)) }
            return acc + (latin(a) && latin(b) ? " " : "") + next
        }
    }

    /// How long a pause delivers the joined segments: short after a finished sentence, longer mid-sentence.
    static func pauseToDeliver(_ text: String) -> TimeInterval {
        guard let last = text.trimmingCharacters(in: .whitespaces).last else { return 1.2 }
        return "。？！.?!".contains(last) ? 1.2 : 2.2
    }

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
                } else if self.latest.isEmpty && !self.keepsOpen && Date().timeIntervalSince(self.lastActivity) > 45 {
                    self.finishNow()
                } else if self.joinsSegments {
                    guard !self.latest.isEmpty else { return }
                    let quiet = Date().timeIntervalSince(self.lastWords)
                    if quiet > 0.7, !self.cutSent {
                        self.cutSent = true
                        self.recognizer?.cut()
                    }
                    // Finalized by then, or the recognizer never finalized: deliver what is there.
                    let pause = Self.pauseToDeliver(self.latest)
                    if (quiet > pause && self.segment.isEmpty) || quiet > pause + 1.3 { self.flush() }
                } else if !self.streamingUtterances, !self.latest.isEmpty, quiet > 1.6 {
                    self.finishNow()
                }
            }
        }
    }

    /// Ends the take and delivers what was heard. The recognizer gets up to 2 s to send its final text.
    func finishNow() {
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
    func stop() { onEnd = nil; end(error: nil) }

    private func stopAudio() {
        if engine.isRunning { engine.stop() }
        if tapInstalled {
            engine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
    }

    private func end(error: String?) {
        silenceTimer?.invalidate()
        silenceTimer = nil
        finalTimer?.invalidate()
        finalTimer = nil
        stopAudio()
        recognizer?.cancel()
        recognizer = nil
        lastAudio = nil
        // A start still waiting for access, and late callbacks of this take, see that it is over.
        generation += 1
        let callback = onEnd
        onEnd = nil
        callback?(error == nil ? latest : nil, error)
    }
}
