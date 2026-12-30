// Realtime audio (Settings > Voice, Voice menu): the microphone goes straight to the executing agent with no
// speech recognizer and no intent check here. The app streams 16 kHz mono Int16 PCM, 40 ms at a time, to
// ws://127.0.0.1:<port>/agent/audio (src/agent/audio.js); the service feeds it to Gemini Live, either the
// running realtime planner's own session or a listener session that starts, steers and stops tasks itself.
// What comes back is for display: the live transcript, and what was sent to the agent. A take never delivers an
// utterance to the bar, so nothing is sent twice. "Done" ends a take; the service answers {type:"end"} once the
// last words are acted on.
import AVFoundation
import Foundation

enum LiveAudio {
    /// The engine id under AppSettings.speechEngine.
    static let engine = "live"
}

/// What the service did with the user's words.
enum LiveAudioEvent {
    /// A spoken turn ended (for display; the agent already has the audio).
    case heard(String)
    /// The listener decided the last words were not meant for the agent.
    case ignored(String)
    /// action: start, continue, steer or stop. Start and continue are followed by `started`.
    case dispatch(action: String, text: String?, runID: String?)
    case started(runID: String)
    /// A dispatch the service refused (permissions), with its code; voice goes on.
    case refused(String, code: String?)
}

final class LiveAudioInput: StreamingRecognizer, @unchecked Sendable {
    private static let chunkSamples = 640 // 40 ms at 16 kHz

    private let task: URLSessionWebSocketTask
    private let onPartial: (String) -> Void
    private let onEvent: (LiveAudioEvent) -> Void
    private let onFinished: () -> Void
    private let onError: (String) -> Void
    private let queue = DispatchQueue(label: "openskydive.live-audio")
    private let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    private var converter: AVAudioConverter?
    private var pending = [Int16]()
    private var finished = false
    private var over = false
    /// The last finished spoken turn, named when the listener leaves it out.
    private var lastHeard = ""

    /// Callbacks arrive on a background queue. `pushToTalk`: everything said is meant for the agent.
    /// `waitsForSpeech`: the service opens Gemini Live only once it hears speech (voice mode started at launch).
    /// `context`: what was under the pointer, as for a typed task.
    init(port: Int, pushToTalk: Bool, waitsForSpeech: Bool = false, context: [String: Any]?, onPartial: @escaping (String) -> Void,
         onEvent: @escaping (LiveAudioEvent) -> Void, onFinished: @escaping () -> Void, onError: @escaping (String) -> Void) {
        self.onPartial = onPartial
        self.onEvent = onEvent
        self.onFinished = onFinished
        self.onError = onError
        var url = URLComponents(string: "ws://127.0.0.1:\(port)/agent/audio")!
        if pushToTalk { url.queryItems = [URLQueryItem(name: "ptt", value: "1")] } else if waitsForSpeech { url.queryItems = [URLQueryItem(name: "wait", value: "1")] }
        task = URLSession.shared.webSocketTask(with: url.url!)
        task.resume()
        if let context, let data = try? JSONSerialization.data(withJSONObject: ["type": "context", "context": context]),
           let text = String(data: data, encoding: .utf8) {
            task.send(.string(text)) { _ in }
        }
        receive()
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: target)
        }
        guard let converter else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
        var fed = false
        converter.convert(to: out, error: nil) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        guard out.frameLength > 0, let samples = out.int16ChannelData?[0] else { return }
        let chunk = Array(UnsafeBufferPointer(start: samples, count: Int(out.frameLength)))
        queue.async {
            guard !self.finished else { return }
            self.pending += chunk
            while self.pending.count >= Self.chunkSamples {
                self.send(Array(self.pending.prefix(Self.chunkSamples)))
                self.pending.removeFirst(Self.chunkSamples)
            }
        }
    }

    /// Gemini Live ends spoken turns at its own pauses.
    func cut() {}

    /// Sends the rest of the audio and "Done"; {type:"end"} follows once the last words are acted on.
    func finish() {
        queue.async {
            guard !self.finished else { return }
            self.finished = true
            if !self.pending.isEmpty { self.send(self.pending) }
            self.pending = []
            self.task.send(.string("Done")) { _ in }
        }
    }

    func cancel() {
        queue.async { self.finished = true; self.over = true }
        task.cancel(with: .goingAway, reason: nil)
    }

    private func send(_ samples: [Int16]) {
        let data = samples.withUnsafeBufferPointer { Data(buffer: $0) } // Int16, little-endian on every Mac
        task.send(.data(data)) { [weak self] error in
            if let error, self?.finished == false { self?.onError(String(ui: "Realtime audio: \(error.localizedDescription)")) }
        }
    }

    private func receive() {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure(let error):
                let done = self.queue.sync { self.over }
                if !done { self.onError(String(ui: "Realtime audio: \(error.localizedDescription)")) }
            case .success(.string(let text)):
                if self.handle(text) { self.receive() }
            case .success:
                self.receive()
            }
        }
    }

    private struct Message: Decodable {
        var type: String?; var text: String?; var final: Bool?; var action: String?; var exit: String?; var run_id: String?; var error: String?; var code: String?
    }

    /// Returns false once the stream is over (end, or an error that closes it).
    private func handle(_ message: String) -> Bool {
        guard let m = try? JSONDecoder().decode(Message.self, from: Data(message.utf8)) else { return true }
        switch m.type {
        case "transcript":
            let text = (m.text ?? "").trimmingCharacters(in: .whitespaces)
            if m.final == true {
                onPartial("")
                if !text.isEmpty { lastHeard = text; onEvent(.heard(text)) }
            } else {
                onPartial(text)
            }
        case "dispatch":
            // "exit" with exit "app" ("quit OpenSkydive") arrives as "quit".
            onEvent(.dispatch(action: m.action == "exit" && m.exit == "app" ? "quit" : m.action ?? "", text: m.text, runID: m.run_id))
        case "ignored":
            onEvent(.ignored(lastHeard))
        case "started":
            if let id = m.run_id { onEvent(.started(runID: id)) }
        case "error":
            let text = localizedLookup(m.error ?? "")
            // A refused dispatch leaves the socket open; a refused session closes it.
            if m.code != nil { onEvent(.refused(text, code: m.code)); return true }
            queue.sync { over = true }
            onError(String(ui: "Realtime audio: \(text)"))
            return false
        case "end":
            queue.sync { over = true }
            onFinished()
            return false
        default:
            break
        }
        return true
    }
}
