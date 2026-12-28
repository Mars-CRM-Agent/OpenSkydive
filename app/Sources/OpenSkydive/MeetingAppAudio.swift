// Remote-party audio capture via ScreenCaptureKit filtered to a target meeting app's processes,
// excluding OpenSkydive's own process audio (excludesCurrentProcessAudio = true).
// Supports automatic reconnect with gap reporting, and offline file injection via OPENSKYDIVE_MEETING_REMOTE_FILE.
import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit

enum MeetingAppAudioError: LocalizedError {
    case noDisplay
    case appNotRunning(String)
    case screenRecordingDenied

    var errorDescription: String? {
        switch self {
        case .noDisplay: return "No display available for meeting audio capture"
        case .appNotRunning(let id): return "Meeting app is not running: \(id)"
        case .screenRecordingDenied: return "Screen recording access is required to capture meeting app audio"
        }
    }
}

final class MeetingAppAudio: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let bundleId: String
    private let onBuffer: (AVAudioPCMBuffer) -> Void
    private let onGap: (Int) -> Void
    private let onStatus: (String) -> Void
    private let queue = DispatchQueue(label: "fun.brezza.openskydive.meeting.remote")
    private let lock = NSLock()
    private let pcmFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!

    private var stream: SCStream?
    private var feedSwitch: FeedSwitch?
    private var stopped = false
    private var disconnectedAt: Date?
    private var reconnectTask: Task<Void, Never>?

    init(bundleId: String,
         onBuffer: @escaping (AVAudioPCMBuffer) -> Void,
         onGap: @escaping (Int) -> Void = { _ in },
         onStatus: @escaping (String) -> Void = { _ in }) {
        self.bundleId = bundleId
        self.onBuffer = onBuffer
        self.onGap = onGap
        self.onStatus = onStatus
    }

    func start() async throws {
        lock.withLock { stopped = false }
        if let scripted = MeetingConfig.scriptedRemoteURL() {
            let sw = FeedSwitch()
            lock.withLock { feedSwitch = sw }
            onStatus("scripted:\(scripted.lastPathComponent)")
            SpeechInput.feed(file: scripted, into: onBuffer, playing: sw)
            return
        }
        guard CGPreflightScreenCaptureAccess() else { throw MeetingAppAudioError.screenRecordingDenied }
        try await attachStream()
    }

    func stop() async {
        let (s, sw, task) = lock.withLock { () -> (SCStream?, FeedSwitch?, Task<Void, Never>?) in
            stopped = true
            let out = (stream, feedSwitch, reconnectTask)
            stream = nil; feedSwitch = nil; reconnectTask = nil
            return out
        }
        task?.cancel()
        sw?.stop()
        if let s { try? await s.stopCapture() }
    }

    private func attachStream() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let display = content.displays.first else { throw MeetingAppAudioError.noDisplay }
        let targets = content.applications.filter { $0.bundleIdentifier == bundleId }
        guard !targets.isEmpty else { throw MeetingAppAudioError.appNotRunning(bundleId) }

        let filter = SCContentFilter(display: display, including: targets, exceptingWindows: [])
        let cfg = SCStreamConfiguration()
        cfg.width = 2
        cfg.height = 2
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        cfg.capturesAudio = true
        cfg.excludesCurrentProcessAudio = true
        cfg.sampleRate = 16_000
        cfg.channelCount = 1

        let scStream = SCStream(filter: filter, configuration: cfg, delegate: self)
        try scStream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
        try await scStream.startCapture()

        let gapMs: Int? = lock.withLock {
            guard !stopped else { return nil }
            stream = scStream
            if let down = disconnectedAt {
                disconnectedAt = nil
                return max(0, Int(Date().timeIntervalSince(down) * 1000))
            }
            return nil
        }
        if let gapMs, gapMs > 150 { onGap(gapMs) }
        onStatus("capturing:\(bundleId)")
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, !lock.withLock({ stopped }) else { return }
        guard let buffer = convertToPCMBuffer(sampleBuffer) else { return }
        onBuffer(buffer)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        let shouldReconnect = lock.withLock { () -> Bool in
            guard !stopped else { return false }
            self.stream = nil
            disconnectedAt = Date()
            return true
        }
        guard shouldReconnect else { return }
        onStatus("reconnecting:\(error.localizedDescription)")
        let task = Task { [weak self] in
            for attempt in 1...5 {
                try? await Task.sleep(nanoseconds: UInt64(attempt) * 500_000_000)
                guard let self, !self.lock.withLock({ self.stopped }) else { return }
                if (try? await self.attachStream()) != nil { return }
            }
            self?.onStatus("mic_only")
        }
        lock.withLock { reconnectTask = task }
    }

    private func convertToPCMBuffer(_ sampleBuffer: CMSampleBuffer) -> AVAudioPCMBuffer? {
        var blockBuffer: CMBlockBuffer?
        var ablSize = 0
        CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: &ablSize, bufferListOut: nil,
            bufferListSize: 0, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
            flags: 0, blockBufferOut: nil
        )
        let raw = UnsafeMutableRawPointer.allocate(
            byteCount: max(ablSize, MemoryLayout<AudioBufferList>.size),
            alignment: MemoryLayout<AudioBufferList>.alignment
        )
        defer { raw.deallocate() }
        let abl = raw.bindMemory(to: AudioBufferList.self, capacity: 1)
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: nil, bufferListOut: abl,
            bufferListSize: ablSize, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, blockBufferOut: &blockBuffer
        )
        guard status == noErr else { return nil }
        let list = UnsafeMutableAudioBufferListPointer(abl)
        guard let first = list.first, let src = first.mData else { return nil }
        let count = Int(first.mDataByteSize) / MemoryLayout<Float>.size
        guard count > 0, let out = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: AVAudioFrameCount(count)),
              let dst = out.floatChannelData?[0] else { return nil }
        out.frameLength = AVAudioFrameCount(count)
        dst.update(from: src.assumingMemoryBound(to: Float.self), count: count)
        return out
    }
}
