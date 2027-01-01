// Streaming speech recognition with a local model the service runs (sherpa-onnx, Settings > Voice >
// Local models): no audio leaves this computer. The app streams 16 kHz mono Float32 samples to
// ws://127.0.0.1:<port>/voice/stream?model=<id>, 100 ms at a time, and sends "Done" at the end. The
// service answers with {text, segment, is_final, is_eof}: the text of the segment in progress as a
// partial, the whole segment when the model hears a pause (is_final), and is_eof after "Done". Same
// contract as DoubaoASR: each final segment is an utterance.
import AVFoundation
import Foundation

final class LocalASR: StreamingRecognizer, @unchecked Sendable {
    private static let chunkSamples = 1600 // 100 ms at 16 kHz

    private let task: URLSessionWebSocketTask
    private let onPartial: (String) -> Void
    private let onUtterance: (String) -> Void
    private let onFinished: () -> Void
    private let onError: (String) -> Void
    private let queue = DispatchQueue(label: "openskydive.local-asr")
    private let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
    private var converter: AVAudioConverter?
    private var pending = [Float]()
    private var finished = false
    private var connected = false // first receive() success: the handshake is done, sends are safe
    private var queued: [[Float]] = []
    private var lastSegment = -1
    /// Mars Voice moved to an on-device model: its "…" placeholder would hide the bar's note saying so.
    private var movedOnDevice = false
    /// What errors are prefixed with: the local model, or Mars Voice.
    private let label: String
    /// Mars Voice: the final just delivered ended the speech by the service's own gate (2 s of silence; src/voice/mars-relay.js).
    var onEndpoint: (() -> Void)?

    /// Callbacks arrive on a background queue.
    /// `query`: more parameters for the service (Mars Voice: locale and phrases).
    init(model: String, port: Int, label: String = String(ui: "Local voice model"), query: [String: String] = [:],
         onPartial: @escaping (String) -> Void, onUtterance: @escaping (String) -> Void,
         onFinished: @escaping () -> Void, onError: @escaping (String) -> Void) {
        self.label = label
        self.onPartial = onPartial
        self.onUtterance = onUtterance
        self.onFinished = onFinished
        self.onError = onError
        var url = URLComponents(string: "ws://127.0.0.1:\(port)/voice/stream")!
        url.queryItems = [URLQueryItem(name: "model", value: model)]
            + query.sorted { $0.key < $1.key }.filter { !$0.value.isEmpty }.map { URLQueryItem(name: $0.key, value: $0.value) }
        task = URLSession.shared.webSocketTask(with: url.url!)
        task.resume()
        receive()
        // The handshake usually finishes in well under this; sends before it fail with
        // "Socket is not connected". Flush what piled up once the socket is open.
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.3) { [weak self] in
            guard let self, !self.connected else { return }
            self.connected = true
            let flush = self.queued; self.queued = []
            for chunk in flush { self.send(chunk) }
        }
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
        guard out.frameLength > 0, let samples = out.floatChannelData?[0] else { return }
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

    /// The model ends segments at its own pauses.
    func cut() {}

    /// Sends the rest of the audio and "Done"; the last segment and is_eof follow.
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
        queue.async { self.finished = true }
        task.cancel(with: .goingAway, reason: nil)
    }

    private func send(_ samples: [Float]) {
        if !connected { queued.append(samples); return }
        let data = samples.withUnsafeBufferPointer { Data(buffer: $0) } // Float32, little-endian on every Mac
        task.send(.data(data)) { [weak self] error in
            if let error, self?.finished == false { self?.onError("\(self?.label ?? ""): \(error.localizedDescription)") }
        }
    }

    private func receive() {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure(let error):
                if !self.finished { self.onError("\(self.label): \(error.localizedDescription)") }
            case .success:
                if !self.connected {
                    self.connected = true
                    let flush = self.queued; self.queued = []
                    for chunk in flush { self.send(chunk) }
                }
                if case .success(.string(let text)) = result {
                    if self.handle(text) { self.receive() }
                } else { self.receive() }
            }
        }
    }

    private struct Result: Decodable { var text: String?; var segment: Int?; var is_final: Bool?; var is_eof: Bool?; var endpoint: Bool?; var error: String?; var notice: String?; var model: String?; var reason: String? }

    /// Returns false once the stream is over (is_eof or an error).
    private func handle(_ message: String) -> Bool {
        guard let r = try? JSONDecoder().decode(Result.self, from: Data(message.utf8)) else { return true }
        if let error = r.error { onError("\(label): \(localizedLookup(error))"); return false }
        // Mars Voice moved this take to an on-device model (src/voice/fallback.js), or it started on one
        // (reason "local-first", src/voice/local-first.js): the bar says so.
        if r.notice != nil {
            movedOnDevice = true
            let model = r.model ?? ""
            DispatchQueue.main.async { NotificationCenter.default.post(name: MarsVoice.fallbackNotice, object: model, userInfo: ["reason": r.reason ?? ""]) }
            return true
        }
        let text = (r.text ?? "").trimmingCharacters(in: .whitespaces)
        if r.is_final == true {
            if !text.isEmpty, (r.segment ?? 0) != lastSegment || r.is_eof != true {
                lastSegment = r.segment ?? 0
                onUtterance(text)
                if r.endpoint == true { onEndpoint?() }
            }
            if r.is_eof == true { onFinished(); return false }
            onPartial("")
        } else if !(movedOnDevice && text == "…") {
            onPartial(text)
        }
        return true
    }
}
