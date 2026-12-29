// Spoken feedback for the command bar: the live-video planner's own voice (founder 2026-12-22: "语音用 Gemini API，
// 只有流式视频模型开启才有语音，而不是本地语音合成声音"). Gemini Live, Mars-Live and Doubao Seed-Realtime answer in
// audio; the service passes it on as `voice` events (src/agent/voiceout.js) and this class plays them: PCM16 mono
// chunks, queued in order on one player node. Nothing is synthesized on this Mac, and a screenshot-mode planner
// (Flare, Ember, a local model) sends no voice, so the bar is silent then.
// Turned off by Settings > Voice > "Voice feedback", the command bar's speaker button, or "别说话了".
// Barge-in: the user talks over it. In realtime audio the planner's own voice activity detection interrupts it and
// the service sends `flush`; with a speech recognizer, `bargeIn(_:)` stops it when a partial take holds words this
// voice did not say, and the rest of that generation is dropped. `recentLines` (what the voice said, from the
// model's transcription) goes with each take to POST /agent/intent, which leaves out a take that is only its echo.
// OPENSKYDIVE_SPEECH_LOG=<file> appends what is played and when it stops, for scripted end-to-end checks.
import AVFoundation
import Foundation

@MainActor
final class SpeechOutput {
    static let shared = SpeechOutput()

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private var format: AVAudioFormat?
    /// Buffers scheduled and not yet played; `epoch` tells a stale completion (after stop) from a live one.
    private var pending = 0
    private var epoch = 0
    /// The generation being played, and one the user talked over: the rest of it is dropped.
    private var current: String?
    private var cut: Set<String> = []
    /// What each generation said (the model's transcription); `end` is nil while it plays.
    private var recent: [(key: String, text: String, end: Date?)] = []
    private static let echoWindow: TimeInterval = 5
    /// When the voice last became audible and last fell silent (quietMs).
    private var audibleAt: Date?
    private var quietAt: Date?
    private var idle: Task<Void, Never>?
    private let logURL = ProcessInfo.processInfo.environment["OPENSKYDIVE_SPEECH_LOG"].map { URL(fileURLWithPath: $0) }

    /// Loudness, 0…1 (AppSettings.voiceVolume).
    var volume: Float = 1 { didSet { player.volume = volume } }

    init() {
        engine.attach(player)
        volume = Float(AppSettings.shared.voiceVolume)
    }

    var isSpeaking: Bool { pending > 0 }

    /// A chunk of the planner's voice: PCM16 LE mono at `rate`.
    func play(_ pcm: Data, rate: Double, key: String) {
        guard !cut.contains(key), let buffer = buffer(pcm, rate: rate) else { return }
        if current != key { current = key; log("speak \(key)") }
        idle?.cancel()
        if !engine.isRunning {
            engine.prepare()
            do { try engine.start() } catch { log("engine failed \(error.localizedDescription)"); return }
        }
        SpeechTrack.shared.append(buffer) // OPENSKYDIVE_SPEECH_WAV only
        let first = pending == 0
        pending += 1
        let mine = epoch
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor in self?.played(epoch: mine) }
        }
        if !player.isPlaying { player.play() }
        if first { audibleAt = Date(); log("audible \(key)") } // the e2e logs measure latency from the event to here
    }

    /// What a generation says, as its transcription arrives: the echo filter's words.
    func words(_ text: String, key: String) {
        guard !cut.contains(key) else { return }
        if let i = recent.lastIndex(where: { $0.key == key }) { recent[i].text += text; recent[i].end = nil; return }
        recent.append((key, text, nil))
        if recent.count > 6 { recent.removeFirst(recent.count - 6) }
    }

    /// The service says the generation was interrupted (the user spoke into the live session) or cancelled.
    func flush(_ key: String, reason: String) {
        cut.insert(key)
        if current == key { stop("flush \(reason)") }
    }

    func stop(_ reason: String = "stop") {
        if let current { cut.insert(current) }
        if cut.count > 50 { cut.removeAll() }
        guard pending > 0 else { return }
        epoch += 1
        pending = 0
        player.stop()
        SpeechTrack.shared.cut()
        ended("stopped")
        log("stop \(reason)")
    }

    /// What was said within the last few seconds (or is being said), for the intent check's echo filter.
    var recentLines: [String] {
        let now = Date()
        return recent.filter { $0.end.map { now.timeIntervalSince($0) < Self.echoWindow } ?? true }.map(\.text)
    }

    /// The user talks over the voice: a partial take with at least two words (CJK characters) of its own stops it.
    /// Echo of the voice itself never does (EchoWords). Returns true when it stopped speaking.
    @discardableResult
    func bargeIn(_ partial: String) -> Bool {
        guard isSpeaking else { return false }
        guard EchoWords.own(partial, said: recentLines).count >= 2 else { return false }
        stop("barge-in \(partial)")
        return true
    }

    private func played(epoch mine: Int) {
        guard mine == epoch, pending > 0 else { return }
        pending -= 1
        guard pending == 0 else { return }
        ended("done")
        log("done \(current ?? "-")")
        // The output device stays open a moment for the next generation, then is released.
        idle = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, !Task.isCancelled, self.pending == 0 else { return }
            self.player.stop()
            self.engine.stop()
        }
    }

    /// How long the voice had been silent at `onset` (when the sound of a take's last words began), in ms: 0 when it
    /// was playing then or has played since, nil when it has not played lately. Sent with the take as voice_quiet_ms:
    /// a short reply said after the voice stopped is the user's even in the voice's words (src/agent/echo-reply.js).
    func quietMs(at onset: Date) -> Int? {
        guard let audibleAt, Date().timeIntervalSince(audibleAt) < 60 else { return nil }
        guard !isSpeaking, let quietAt, audibleAt <= onset, onset != .distantPast else { return 0 }
        return max(0, Int(onset.timeIntervalSince(quietAt) * 1000))
    }

    private func ended(_ how: String) {
        quietAt = Date()
        for i in recent.indices where recent[i].end == nil { recent[i].end = Date() }
    }

    /// PCM16 LE mono into a Float32 buffer of the player's format (reconnected when the rate changes).
    private func buffer(_ pcm: Data, rate: Double) -> AVAudioPCMBuffer? {
        let frames = pcm.count / 2
        guard frames > 0 else { return nil }
        if format?.sampleRate != rate {
            guard let f = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false) else { return nil }
            if engine.isRunning { player.stop(); engine.stop(); pending = 0; epoch += 1 }
            engine.connect(player, to: engine.mainMixerNode, format: f)
            format = f
        }
        guard let format, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)),
              let out = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = AVAudioFrameCount(frames)
        pcm.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            for i in 0..<frames { out[i] = Float(Int16(littleEndian: samples[i])) / 32768 }
        }
        return buffer
    }

    /// A decision about speech (skipped, a take heard, a verdict), in the same log for scripted checks.
    func note(_ line: String) { log(line) }

    private func log(_ line: String) {
        NSLog("OpenSkydive: speech \(line)")
        guard let logURL else { return }
        let entry = "\(ISO8601DateFormatter().string(from: Date())) \(line)\n"
        if let h = try? FileHandle(forWritingTo: logURL) { h.seekToEndOfFile(); h.write(Data(entry.utf8)); try? h.close() }
        else { try? Data(entry.utf8).write(to: logURL) }
    }
}
