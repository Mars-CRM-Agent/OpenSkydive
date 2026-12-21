// OPENSKYDIVE_SPEECH_WAV=<file> (scripted end-to-end recordings only; off by default): every chunk SpeechOutput plays
// is also written to a mono 16-bit WAV on a timeline that starts when the app launched, at the moment it starts
// playing (after the chunk before it, since Live sends audio faster than it plays). A screen recording started at a
// known time is then muxed with this track, so the video carries exactly what the app played. The file's first line
// in the speech log ("track <epoch>") says when its time zero was.
import AVFoundation
import Foundation

@MainActor
final class SpeechTrack {
    static let shared = SpeechTrack()
    private let file: AVAudioFile?
    private let start = Date()
    private var end: Double = 0 // seconds of the track written so far
    private let rate: Double = 24000

    private init() {
        guard let path = ProcessInfo.processInfo.environment["OPENSKYDIVE_SPEECH_WAV"],
              let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000, channels: 1, interleaved: false) else { file = nil; return }
        file = try? AVAudioFile(forWriting: URL(fileURLWithPath: path), settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 24000,
                                AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false],
                                commonFormat: format.commonFormat, interleaved: false)
        SpeechOutput.shared.note("track \(start.timeIntervalSince1970)")
    }

    /// A chunk about to play (Float32 mono at `rate`, the rate Live sends).
    func append(_ buffer: AVAudioPCMBuffer) {
        guard let file, buffer.format.sampleRate == rate else { return }
        let at = max(end, Date().timeIntervalSince(start))
        let gap = AVAudioFrameCount(max(0, (at - end) * rate))
        if gap > 0, let silence = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: gap) {
            silence.frameLength = gap
            silence.floatChannelData?[0].update(repeating: 0, count: Int(gap))
            try? file.write(from: silence)
        }
        try? file.write(from: buffer)
        end = at + Double(buffer.frameLength) / rate
    }

    /// Ends a generation that was cut: the track stops where playback stopped.
    func cut() { end = min(end, Date().timeIntervalSince(start)) }
}
