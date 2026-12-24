// Spoken feedback events from GET /events (src/agent/voiceout.js): a live-video planner's own voice, sent live and
// never replayed. Each carries the run and the planner's generation, and one of: a chunk of audio (base64 PCM16 LE
// mono at `rate`), the words that audio says (for the echo filter), or `flush` (the generation was interrupted).
import Foundation

extension AgentClient {
    static func decodeAll(_ payload: String) -> [AgentEvent] {
        if let event = decode(payload) ?? decodeVoice(payload) { return [event] }
        return []
    }

    private static func decodeVoice(_ payload: String) -> AgentEvent? {
        guard let data = payload.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              o["type"] as? String == "voice" else { return nil }
        let audio = (o["audio"] as? String).flatMap { Data(base64Encoded: $0) }
        return .voice(VoiceChunk(runID: o["run_id"] as? String, gen: o["gen"] as? Int ?? 0, audio: audio,
                                 rate: o["rate"] as? Double ?? 24000, text: o["text"] as? String, flush: o["flush"] as? String,
                                 error: (o["error"] as? String).map(PairedBarNames.neutral)))
    }
}

/// One `voice` event: audio to play, the words it says, or a flush of its generation.
struct VoiceChunk {
    let runID: String?
    let gen: Int
    let audio: Data?
    let rate: Double
    let text: String?
    let flush: String?
    /// The run stays silent (src/agent/tts.js): signed out, no plan, credits used up, offline or a failed line.
    let error: String?
    /// The generation it belongs to, as SpeechOutput keys it.
    var key: String { "\(runID ?? "-")#\(gen)" }
}
