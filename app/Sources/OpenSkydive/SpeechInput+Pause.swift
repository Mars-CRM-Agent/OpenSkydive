// When voice mode sends what was heard (issue #49). Recognizers end an utterance at a short pause of their own
// (Doubao's server VAD after 1 s, a local model after 0.5 to 1 s, Apple dictation even at a comma), which is
// shorter than a speaker thinking mid-instruction. So in voice mode their utterances are joined, and the joined
// text is sent once the speaker has been quiet for the user's "Send after a pause of" (2 s by default, 1-4 s in
// Settings > Voice) and the recognizer has finalized what it heard (no live partial). Quiet is measured from the
// microphone: the last sound above the room's noise floor (SoundGate). Recognizer timing is no measure of it: a
// cloud recognizer shows the first word after a pause half a second late, a local model decodes a second behind,
// and Mars Voice sends no partials at all. Only when the level is unknown does the last new word stand in.
// Punctuation is not used: recognizers put a full stop on a half sentence cut at a pause, and leave it off a
// finished command.
import Foundation
import os

enum VoicePause {
    static let range: ClosedRange<Double> = 1...4
    static let step = 0.5
    static let standard = 2.0
    static func clamp(_ seconds: Double) -> Double { min(max((seconds / step).rounded() * step, range.lowerBound), range.upperBound) }
}

/// Speech onset from the microphone level (SpeechInput.rms, 0-1): a level well above the slowly tracked noise
/// floor is sound. A steady noise raises the floor within about 10 s, so it stops counting as sound.
struct SoundGate {
    private var floor: CGFloat = 0.02
    private(set) var last = Date.distantPast
    /// The microphone has been heard above the floor in this take, so `last` measures the pause.
    var known: Bool { last != .distantPast }

    mutating func hear(_ level: CGFloat, at now: Date = Date()) {
        floor = level < floor ? level : floor + (level - floor) * 0.002
        if level > max(0.08, floor * 3) { last = now }
    }
}

/// Watches an Apple speech take for speech-level microphone audio that produces no partial or utterance (issue #136):
/// after `minSpeechSeconds` of sound above the adaptive noise floor and `waitSeconds` elapsed with no words,
/// `due()` returns the elapsed seconds so HUDModel can fall back to an installed local model or guide to Settings > Voice.
struct SilentSpeechWatch {
    static let minSpeechSeconds: TimeInterval = 1.2
    static let waitSeconds: TimeInterval = 4.5
    private var floor: CGFloat = 0.02
    private var activeSeconds: TimeInterval = 0
    private var firstSpeech: Date?
    private var lastSample: Date?
    private var disabled = true

    mutating func reset(enabled: Bool) {
        floor = 0.02
        activeSeconds = 0
        firstSpeech = nil
        lastSample = nil
        disabled = !enabled
    }

    mutating func noteWords() { disabled = true }
    var hadSpeech: Bool { !disabled && activeSeconds >= Self.minSpeechSeconds }

    mutating func hear(_ level: CGFloat, at now: Date = Date()) {
        guard !disabled else { return }
        floor = level < floor ? level : floor + (level - floor) * 0.002
        if level > max(0.08, floor * 3) {
            if firstSpeech == nil { firstSpeech = now }
            if let prev = lastSample {
                let dt = now.timeIntervalSince(prev)
                if dt > 0, dt <= 0.5 { activeSeconds += dt }
            }
        }
        lastSample = now
    }

    func due(at now: Date = Date()) -> TimeInterval? {
        guard !disabled, let start = firstSpeech, activeSeconds >= Self.minSpeechSeconds else { return nil }
        let elapsed = now.timeIntervalSince(start)
        return elapsed >= Self.waitSeconds ? elapsed : nil
    }
}

extension SpeechInput {
    /// Voice-mode timing (lengths and seconds only, never the words): `log stream --predicate 'category == "voice"'`.
    static let log = Logger(subsystem: "fun.brezza.openskydive.app", category: "voice")

    static func logUtterance(_ text: String, held: Int, since lastWord: Date) {
        note(String(format: "utterance %d chars, %d held, speech ended %.2f s ago", text.count, held, Date().timeIntervalSince(lastWord)))
    }

    static func logSend(_ text: String, quiet: TimeInterval, words: TimeInterval) {
        note(String(format: "send %d chars after %.2f s quiet (no new words for %.2f s)", text.count, quiet, words))
    }

    static func logNoWords(_ elapsed: TimeInterval) {
        note(String(format: "no words after %.2f s of speech-level audio", elapsed))
    }

    /// Scripted checks also get the lines in OPENSKYDIVE_VOICE_LOG: the unified log drops a busy process's lines.
    private static func note(_ line: String) {
        log.notice("\(line, privacy: .public)")
        guard let path = ProcessInfo.processInfo.environment["OPENSKYDIVE_VOICE_LOG"],
              let file = FileHandle(forWritingAtPath: path) ?? (FileManager.default.createFile(atPath: path, contents: nil) ? FileHandle(forWritingAtPath: path) : nil) else { return }
        file.seekToEndOfFile()
        file.write(Data("\(ISO8601DateFormatter().string(from: Date())) \(line)\n".utf8))
        try? file.close()
    }

    /// When the speech of an utterance that came without partials ended: the last sound the microphone heard
    /// after the previous word, or now when no level is known.
    func speechEnd(after previous: Date) -> Date { sound.last > previous ? min(sound.last, Date()) : Date() }

    /// The partial an offline local model shows while the user speaks (src/voice/worker.js): speech, no words yet.
    static let speaking = "…"

    /// Joins segments: a space between two Latin words or numbers, nothing between Chinese ones.
    static func join(_ parts: [String]) -> String {
        parts.reduce("") { acc, next in
            guard let a = acc.last, let b = next.first else { return acc + next }
            let latin: (Character) -> Bool = { $0.isASCII && ($0.isLetter || $0.isNumber || ",.?!;:".contains($0)) }
            return acc + (latin(a) && latin(b) ? " " : "") + next
        }
    }

    /// Whether the joined text is sent now. `quiet`: seconds the speaker has been quiet; `segment`: the live partial.
    /// Apple dictation is asked to finalize at 0.7 s and may never do it, so its partial is sent 1.3 s later.
    /// A recognizer with its own endpoint (`endpointed`) always finalizes; its partial is waited for, unless it
    /// stopped changing for 4 s more (a stuck stream), and never while it is only the speaking placeholder.
    static func deliversNow(segment: String, quiet: TimeInterval, pause: TimeInterval, endpointed: Bool) -> Bool {
        guard quiet > pause else { return false }
        if segment.isEmpty { return true }
        if endpointed { return segment != speaking && quiet > pause + 4 }
        return quiet > pause + 1.3
    }
}
