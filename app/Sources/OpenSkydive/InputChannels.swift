// One channel from a multi-channel microphone input. An audio interface with several inputs (a two-input USB
// interface, say) reaches the engine's tap with one channel per input, and the voice may be on any of them. The
// recognizers convert to mono with a plain AVAudioConverter, which keeps channel 0 and drops the rest, and the
// level meter reads channel 0 only, so a microphone on input 2 was never heard (#206).
import AVFoundation

enum InputChannels {
    /// The loudest channel of each buffer as a mono buffer; a mono or interleaved buffer is passed through.
    /// Picking a channel keeps the voice at its own level, where averaging eight inputs would cut it by 18 dB.
    static func loudest(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer {
        let channels = Int(buffer.format.channelCount), frames = Int(buffer.frameLength)
        guard channels > 1, frames > 0, !buffer.format.isInterleaved, let data = buffer.floatChannelData,
              let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: buffer.format.sampleRate,
                                       channels: 1, interleaved: false),
              let out = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: buffer.frameLength),
              let target = out.floatChannelData?[0] else { return buffer }
        var best = 0, bestEnergy: Float = -1
        for c in 0..<channels {
            var energy: Float = 0
            for i in 0..<frames { energy += data[c][i] * data[c][i] }
            if energy > bestEnergy { best = c; bestEnergy = energy }
        }
        target.update(from: data[best], count: frames)
        out.frameLength = buffer.frameLength
        return out
    }
}
