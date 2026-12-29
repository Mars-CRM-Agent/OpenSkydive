// Audio helpers of SpeechInput: microphone and speech permission, the level of a buffer, and a recording played
// into a take in place of the microphone (scripted end-to-end checks, OPENSKYDIVE_VOICE_FILE).
import AVFoundation
import Speech

/// Whether a scripted recording still plays: cleared when its take stops, as a microphone stops sending.
final class FeedSwitch: @unchecked Sendable {
    private let lock = NSLock()
    private var on = true
    var playing: Bool { lock.lock(); defer { lock.unlock() }; return on }
    func stop() { lock.lock(); on = false; lock.unlock() }
}

extension SpeechInput {
    /// Reads an audio file in real time (100 ms buffers), then 3 s of silence, into a recognizer sink, until
    /// `playing` is stopped (the take ended): a recording that played on after a spoken exit held the bar's
    /// collapse for up to 1.5 s in scripted checks (build 995), which a real microphone never does.
    nonisolated static func feed(file url: URL, into sink: @escaping (AVAudioPCMBuffer) -> Void, playing: FeedSwitch) {
        Thread.detachNewThread {
            guard let file = try? AVAudioFile(forReading: url) else { return }
            let format = file.processingFormat, frames = AVAudioFrameCount(format.sampleRate / 10)
            for _ in 0..<Int(file.length / Int64(frames)) + 30 {
                guard playing.playing, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return }
                if (try? file.read(into: buffer, frameCount: frames)) == nil || buffer.frameLength == 0 {
                    buffer.frameLength = frames // silence after the recording
                    for c in 0..<Int(format.channelCount) { buffer.floatChannelData?[c].update(repeating: 0, count: Int(frames)) }
                }
                sink(buffer)
                Thread.sleep(forTimeInterval: 0.1)
            }
        }
    }


    static func authorized(speech needsSpeech: Bool) async -> Bool {
        if needsSpeech {
            let speech = await withCheckedContinuation { c in
                SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
            }
            guard speech else { return false }
        }
        return await AVCaptureDevice.requestAccess(for: .audio)
    }

    /// The engine's input node, with the system's voice processing (echo cancellation) on when EchoRoute wants it: the
    /// computer's voice plays from the speakers (SpeechOutput) and must not come back through the microphone, as the
    /// planner's next instruction in realtime audio or as a new task with a recognizer. Measured 2026-12-22 on Studio
    /// Display speakers: the voice reached the microphone at -38 dBFS, -58 dBFS with voice processing. Sets other-audio
    /// ducking to `.min` (advanced ducking off) so macOS lowers other apps' audio as little as possible while voice
    /// processing is active (issue #385). `agc`: the system's gain control, kept for Mars-Live only; for a recognizer
    /// it raised the microphone about 25 dB (bench 2026-12-26), so people across the room were heard and ran into the
    /// user's words, which a plain microphone did not do.
    static func echoCancelled(_ engine: AVAudioEngine, _ on: Bool, agc: Bool = true) -> AVAudioInputNode {
        let input = engine.inputNode
        if input.isVoiceProcessingEnabled != on {
            if engine.isRunning { engine.stop() }
            do { try input.setVoiceProcessingEnabled(on) } catch { NSLog("OpenSkydive: voice processing \(on) failed: \(error)") }
            note("voice processing \(on ? "on" : "off")")
        }
        if on, input.isVoiceProcessingAGCEnabled != agc { input.isVoiceProcessingAGCEnabled = agc }
        if input.isVoiceProcessingEnabled, #available(macOS 14, *) {
            input.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
        }
        return input
    }

    /// The first microphone buffer of a take: how long after start() it came, in the voice log (EchoRoute's cost).
    func logFirstAudio() {
        guard let started = startedAt else { return }
        startedAt = nil
        Self.note(String(format: "first audio after %.0f ms", Date().timeIntervalSince(started) * 1000))
    }

    nonisolated static func rms(_ buffer: AVAudioPCMBuffer) -> CGFloat {
        guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(buffer.frameLength) { sum += data[i] * data[i] }
        let rms = sqrt(sum / Float(buffer.frameLength))
        return CGFloat(min(1, rms * 12))
    }
}
