// Mars Voice streaming client for a single meeting track (me or remote).
// Streams Float32 16 kHz mono PCM to /meeting/stream (isolated from /voice/stream and /agent/audio).
import AVFoundation
import Foundation

final class MeetingMarsASR: StreamingRecognizer, @unchecked Sendable {
    private let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!
    private let session: URLSession
    private let socket: URLSessionWebSocketTask
    private let onPartial: (String) -> Void
    private let onUtterance: (String) -> Void
    private let onFinished: () -> Void
    private let onError: (String) -> Void
    private let lock = NSLock()
    private var ended = false

    init(port: Int, sessionId: String, track: MeetingTrack, locale: Locale,
         onPartial: @escaping (String) -> Void, onUtterance: @escaping (String) -> Void,
         onFinished: @escaping () -> Void, onError: @escaping (String) -> Void) {
        self.onPartial = onPartial
        self.onUtterance = onUtterance
        self.onFinished = onFinished
        self.onError = onError
        var comps = URLComponents()
        comps.scheme = "ws"
        comps.host = "127.0.0.1"
        comps.port = port
        comps.path = "/meeting/stream"
        comps.queryItems = [
            URLQueryItem(name: "session", value: sessionId),
            URLQueryItem(name: "track", value: track.rawValue),
            URLQueryItem(name: "model", value: MarsVoice.engine),
            URLQueryItem(name: "locale", value: locale.identifier(.bcp47)),
        ]
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        session = URLSession(configuration: cfg)
        var req = URLRequest(url: comps.url!)
        if let tok = ProcessInfo.processInfo.environment["OPENSKYDIVE_TOKEN"], !tok.isEmpty {
            req.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization")
        }
        socket = session.webSocketTask(with: req)
        socket.resume()
        receiveLoop()
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        guard !lock.withLock({ ended }), let ch = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
        let data = Data(bytes: ch, count: Int(buffer.frameLength) * MemoryLayout<Float>.size)
        socket.send(.data(data)) { _ in }
    }

    func cut() {}

    func finish() {
        guard !lock.withLock({ ended }) else { return }
        socket.send(.string("Done")) { _ in }
    }

    func cancel() {
        let wasEnded = lock.withLock { defer { ended = true }; return ended }
        guard !wasEnded else { return }
        socket.cancel(with: .normalClosure, reason: nil)
        session.invalidateAndCancel()
    }

    private func receiveLoop() {
        socket.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure(let err):
                if !self.lock.withLock({ self.ended }) {
                    self.lock.withLock { self.ended = true }
                    self.onError(err.localizedDescription)
                }
            case .success(let msg):
                if case .string(let s) = msg, let data = s.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    if let err = obj["error"] as? String {
                        self.lock.withLock { self.ended = true }
                        self.onError(err)
                        return
                    }
                    let text = (obj["text"] as? String) ?? ""
                    let isFinal = (obj["is_final"] as? Bool) ?? false
                    let isEof = (obj["is_eof"] as? Bool) ?? false
                    if !text.isEmpty {
                        isFinal ? self.onUtterance(text) : self.onPartial(text)
                    }
                    if isEof {
                        self.lock.withLock { self.ended = true }
                        self.onFinished()
                        self.session.finishTasksAndInvalidate()
                        return
                    }
                }
                self.receiveLoop()
            }
        }
    }
}
