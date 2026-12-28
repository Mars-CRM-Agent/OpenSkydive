// Two-track meeting capture coordinator (T1 + T2 client bridge).
// Captures "me" (microphone or OPENSKYDIVE_VOICE_FILE) and "remote" (ScreenCaptureKit app audio or
// OPENSKYDIVE_MEETING_REMOTE_FILE), writes both tracks via MeetingTrackWriter, and runs independent
// live transcription (AppleASR on macOS 26+, or Mars Voice via /meeting/stream).
// Strictly isolated from the agent/listener pipeline: never invokes /agent/intent or /agent/audio.
import AVFoundation
import Foundation

struct MeetingTranscriptLine: Codable, Sendable {
    let track: MeetingTrack
    let text: String
    let isFinal: Bool
    let timestamp: Date
}

@MainActor
final class MeetingCapture {
    private let audioEngine = AVAudioEngine()
    private var micTapInstalled = false
    private var micFeed: FeedSwitch?
    private var remoteAudio: MeetingAppAudio?
    private let writerLock = NSLock()
    private nonisolated(unsafe) var activeWriter: MeetingTrackWriter?
    private var meRecognizer: StreamingRecognizer?
    private var remoteRecognizer: StreamingRecognizer?
    private var meConverter: AVAudioConverter?
    private let mono16k = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!
    private var active = false

    var onTranscript: ((MeetingTranscriptLine) -> Void)?
    var onStatus: ((String) -> Void)?

    func start(sessionDir: URL, appBundleId: String, servicePort: Int, sessionId: String,
               locale: Locale = Locale.current, config: MeetingConfig = .current()) async throws {
        guard !active else { return }
        active = true

        if config.saveRawRecording != .transcriptOnly {
            let w = try MeetingTrackWriter(directory: sessionDir)
            writerLock.withLock { activeWriter = w }
        }

        let resolved = config.transcriptionEngine.resolved()
        meRecognizer = await makeRecognizer(track: .me, engine: resolved, servicePort: servicePort, sessionId: sessionId, locale: locale)
        remoteRecognizer = await makeRecognizer(track: .remote, engine: resolved, servicePort: servicePort, sessionId: sessionId, locale: locale)

        // Start remote track (gracefully falls back to mic_only if app is unavailable).
        let remote = MeetingAppAudio(
            bundleId: appBundleId,
            onBuffer: { [weak self] buf in self?.handleBuffer(track: .remote, buffer: buf) },
            onGap: { [weak self] ms in self?.currentWriter()?.fillGap(track: .remote, durationMs: ms) },
            onStatus: { [weak self] st in Task { @MainActor in self?.onStatus?("remote:\(st)") } }
        )
        remoteAudio = remote
        do {
            try await remote.start()
        } catch {
            onStatus?("remote:mic_only:\(error.localizedDescription)")
        }

        // Start mic track (scripted OPENSKYDIVE_VOICE_FILE or real AVAudioEngine with echo cancellation off).
        if let rawEnv = ProcessInfo.processInfo.environment["OPENSKYDIVE_VOICE_FILE"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !rawEnv.isEmpty {
            let firstPath = rawEnv.split(separator: ":").first.map(String.init) ?? rawEnv
            let sw = FeedSwitch()
            micFeed = sw
            SpeechInput.feed(file: URL(fileURLWithPath: firstPath), into: { [weak self] buf in
                self?.handleBuffer(track: .me, buffer: buf)
            }, playing: sw)
        } else {
            let input = SpeechInput.echoCancelled(audioEngine, false)
            let fmt = input.outputFormat(forBus: 0)
            input.installTap(onBus: 0, bufferSize: 1600, format: fmt) { [weak self] buf, _ in
                self?.handleBuffer(track: .me, buffer: buf)
            }
            micTapInstalled = true
            try audioEngine.start()
        }
    }

    func stop() async -> (meWav: URL, remoteWav: URL)? {
        guard active else { return nil }
        active = false
        micFeed?.stop(); micFeed = nil
        if micTapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            audioEngine.stop()
            micTapInstalled = false
        }
        await remoteAudio?.stop(); remoteAudio = nil
        meRecognizer?.finish(); meRecognizer = nil
        remoteRecognizer?.finish(); remoteRecognizer = nil
        let w = writerLock.withLock { () -> MeetingTrackWriter? in
            defer { activeWriter = nil }
            return activeWriter
        }
        return try? w?.finalize()
    }

    private nonisolated func currentWriter() -> MeetingTrackWriter? {
        writerLock.withLock { activeWriter }
    }

    private nonisolated func handleBuffer(track: MeetingTrack, buffer: AVAudioPCMBuffer) {
        let converted = resampleTo16kMono(buffer) ?? buffer
        if let ch = converted.floatChannelData?[0], converted.frameLength > 0 {
            let samples = UnsafeBufferPointer(start: ch, count: Int(converted.frameLength))
            currentWriter()?.append(track: track, floatSamples: samples)
        }
        Task { @MainActor [weak self] in
            guard let self, self.active else { return }
            (track == .me ? self.meRecognizer : self.remoteRecognizer)?.append(converted)
        }
    }

    private nonisolated func resampleTo16kMono(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if buffer.format.sampleRate == 16_000 && buffer.format.channelCount == 1 && buffer.format.commonFormat == .pcmFormatFloat32 {
            return buffer
        }
        guard let conv = AVAudioConverter(from: buffer.format, to: mono16k) else { return nil }
        let cap = AVAudioFrameCount(Double(buffer.frameLength) * 16_000.0 / buffer.format.sampleRate) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: mono16k, frameCapacity: cap) else { return nil }
        var fed = false
        conv.convert(to: out, error: nil) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true; status.pointee = .haveData; return buffer
        }
        return out.frameLength > 0 ? out : nil
    }

    private func makeRecognizer(track: MeetingTrack, engine: MeetingTranscriptionEngine,
                                servicePort: Int, sessionId: String, locale: Locale) async -> StreamingRecognizer? {
        let emit: (String, Bool) -> Void = { [weak self] text, isFinal in
            let line = MeetingTranscriptLine(track: track, text: text, isFinal: isFinal, timestamp: Date())
            Task { @MainActor in self?.onTranscript?(line) }
        }
        if engine == .apple, #available(macOS 26, *), let dictation = await AppleASR.supportedLocale(for: locale) {
            return AppleASR(
                locale: dictation, vocabulary: [],
                onPartial: { emit($0, false) },
                onUtterance: { emit($0, true) },
                onFinished: {},
                onError: { [weak self] err in Task { @MainActor in self?.onStatus?("\(track.rawValue):asr_err:\(err)") } }
            )
        }
        return MeetingMarsASR(
            port: servicePort, sessionId: sessionId, track: track, locale: locale,
            onPartial: { emit($0, false) },
            onUtterance: { emit($0, true) },
            onFinished: {},
            onError: { [weak self] err in Task { @MainActor in self?.onStatus?("\(track.rawValue):asr_err:\(err)") } }
        )
    }
}
