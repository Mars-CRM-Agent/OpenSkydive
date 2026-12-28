// Crash-safe two-track meeting recorder: writes 16 kHz mono Int16 PCM directly to me.pcm and remote.pcm
// with an append-only journal.jsonl, inserts exact zero-filled silence across disconnect/reconnect gaps,
// and finalizes playable WAV files on stop or after an unexpected crash (SIGKILL).
import AVFoundation
import Foundation

enum MeetingTrack: String, Codable, Sendable {
    case me
    case remote
}

final class MeetingTrackWriter: @unchecked Sendable {
    static let sampleRate: Int = 16_000
    static let channels: Int = 1
    static let bytesPerSample: Int = 2

    let directory: URL
    private let lock = NSLock()
    private var handles: [MeetingTrack: FileHandle] = [:]
    private var journal: FileHandle?
    private var byteCounts: [MeetingTrack: Int] = [.me: 0, .remote: 0]
    private var gapCounts: [MeetingTrack: Int] = [.me: 0, .remote: 0]
    private var closed = false

    init(directory: URL) throws {
        self.directory = directory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        for track in [MeetingTrack.me, .remote] {
            let pcmURL = directory.appendingPathComponent("\(track.rawValue).pcm")
            if !FileManager.default.fileExists(atPath: pcmURL.path) {
                FileManager.default.createFile(atPath: pcmURL.path, contents: nil)
            }
            let h = try FileHandle(forWritingTo: pcmURL)
            try h.seekToEnd()
            handles[track] = h
            byteCounts[track] = Int(try h.offset())
        }
        let jURL = directory.appendingPathComponent("journal.jsonl")
        if !FileManager.default.fileExists(atPath: jURL.path) {
            FileManager.default.createFile(atPath: jURL.path, contents: nil)
        }
        let jh = try FileHandle(forWritingTo: jURL)
        try jh.seekToEnd()
        journal = jh
        logEvent(["type": "start", "ts": ISO8601DateFormatter().string(from: Date())])
    }

    /// Appends Float32 mono 16 kHz samples as Int16 LE PCM to the given track.
    func append(track: MeetingTrack, floatSamples: UnsafeBufferPointer<Float>) {
        guard !floatSamples.isEmpty else { return }
        var pcm = Data(capacity: floatSamples.count * Self.bytesPerSample)
        for sample in floatSamples {
            let clamped = max(-1.0, min(1.0, sample))
            var s16 = Int16(clamped * 32767.0).littleEndian
            withUnsafeBytes(of: &s16) { pcm.append(contentsOf: $0) }
        }
        appendPCM(track: track, data: pcm)
    }

    /// Appends raw Int16 LE PCM bytes directly to the given track.
    func appendPCM(track: MeetingTrack, data: Data) {
        guard !data.isEmpty else { return }
        lock.withLock {
            guard !closed, let h = handles[track] else { return }
            try? h.write(contentsOf: data)
            byteCounts[track, default: 0] += data.count
        }
    }

    /// Writes exact zero-filled silence frames to keep tracks aligned across stream disconnects.
    func fillGap(track: MeetingTrack, durationMs: Int) {
        guard durationMs > 0 else { return }
        let frames = (Self.sampleRate * durationMs) / 1000
        guard frames > 0 else { return }
        let silence = Data(count: frames * Self.bytesPerSample)
        lock.withLock {
            guard !closed, let h = handles[track] else { return }
            try? h.write(contentsOf: silence)
            byteCounts[track, default: 0] += silence.count
            gapCounts[track, default: 0] += 1
            logEventUnlocked([
                "type": "gap",
                "track": track.rawValue,
                "gap_ms": durationMs,
                "frames": frames,
                "ts": ISO8601DateFormatter().string(from: Date()),
            ])
        }
    }

    func logEvent(_ payload: [String: Any]) {
        lock.withLock { logEventUnlocked(payload) }
    }

    private func logEventUnlocked(_ payload: [String: Any]) {
        guard let j = journal, let line = try? JSONSerialization.data(withJSONObject: payload) else { return }
        try? j.write(contentsOf: line + Data([0x0A]))
    }

    /// Flushes and closes PCM handles and writes finalized me.wav / remote.wav headers.
    @discardableResult
    func finalize() throws -> (meWav: URL, remoteWav: URL) {
        lock.withLock {
            guard !closed else { return }
            closed = true
            logEventUnlocked([
                "type": "stop",
                "me_bytes": byteCounts[.me, default: 0],
                "remote_bytes": byteCounts[.remote, default: 0],
                "me_gaps": gapCounts[.me, default: 0],
                "remote_gaps": gapCounts[.remote, default: 0],
                "ts": ISO8601DateFormatter().string(from: Date()),
            ])
            for (_, h) in handles { try? h.synchronize(); try? h.close() }
            handles.removeAll()
            try? journal?.synchronize()
            try? journal?.close()
            journal = nil
        }
        return try Self.recover(directory: directory)
    }

    /// Rebuilds valid RIFF WAV files from intact me.pcm / remote.pcm after a normal stop or crash.
    static func recover(directory: URL) throws -> (meWav: URL, remoteWav: URL) {
        let meWav = try wrapPCMAsWAV(
            pcmURL: directory.appendingPathComponent("me.pcm"),
            wavURL: directory.appendingPathComponent("me.wav")
        )
        let remoteWav = try wrapPCMAsWAV(
            pcmURL: directory.appendingPathComponent("remote.pcm"),
            wavURL: directory.appendingPathComponent("remote.wav")
        )
        return (meWav, remoteWav)
    }

    static func wrapPCMAsWAV(pcmURL: URL, wavURL: URL) throws -> URL {
        let raw = (try? Data(contentsOf: pcmURL)) ?? Data()
        // Ensure 2-byte Int16 alignment in case the process was killed mid-write.
        let alignedCount = raw.count - (raw.count % bytesPerSample)
        let pcm = alignedCount == raw.count ? raw : raw.prefix(alignedCount)
        let header = wavHeader(pcmBytes: pcm.count, sampleRate: sampleRate, channels: channels, bitsPerSample: 16)
        var out = Data(capacity: header.count + pcm.count)
        out.append(header)
        out.append(pcm)
        try out.write(to: wavURL, options: .atomic)
        return wavURL
    }

    static func wavHeader(pcmBytes: Int, sampleRate: Int, channels: Int, bitsPerSample: Int) -> Data {
        var data = Data(capacity: 44)
        func appendU32(_ v: UInt32) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
        func appendU16(_ v: UInt16) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
        let byteRate = UInt32(sampleRate * channels * (bitsPerSample / 8))
        let blockAlign = UInt16(channels * (bitsPerSample / 8))
        data.append("RIFF".data(using: .ascii)!)
        appendU32(UInt32(36 + pcmBytes))
        data.append("WAVE".data(using: .ascii)!)
        data.append("fmt ".data(using: .ascii)!)
        appendU32(16)
        appendU16(1) // PCM
        appendU16(UInt16(channels))
        appendU32(UInt32(sampleRate))
        appendU32(byteRate)
        appendU16(blockAlign)
        appendU16(UInt16(bitsPerSample))
        data.append("data".data(using: .ascii)!)
        appendU32(UInt32(pcmBytes))
        return data
    }
}
