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
    /// Mars Voice ends a burst 2 s after its last voiced frame (src/voice/gate.js HANG) and marks that final an endpoint:
    /// the pause then counts from the speech end it implies, not from the microphone level, which a noisy room keeps
    /// "loud" until the 6 s fallback below (7.5 s waits after each command on the Air, 2026-12-24).
    static let serverHang: TimeInterval = 2
}

/// Speech onset from the microphone level (SpeechInput.rms, 0-1): a level well above the slowly tracked noise
/// floor is sound. A steady noise raises the floor within about 10 s, so it stops counting as sound.
struct SoundGate {
    private var floor: CGFloat = 0.02
    private(set) var last = Date.distantPast
    /// When the latest run of sound began (after a quarter second of quiet). Taken as new words arrive, it is when
    /// their sound began, which the echo check compares with when the voice stopped (SpeechInput.wordsOnset).
    private(set) var burst = Date.distantPast
    /// The microphone has been heard above the floor in this take, so `last` measures the pause.
    var known: Bool { last != .distantPast }

    mutating func hear(_ level: CGFloat, at now: Date = Date()) {
        floor = level < floor ? level : floor + (level - floor) * 0.002
        if level > max(0.08, floor * 3) {
            if now.timeIntervalSince(last) > 0.25 { burst = now }
            last = now
        }
    }
}

/// The no-words hint and its button to Settings › Voice (issue #136): on for everyone (founder-approved 2026-12-25);
/// OPENSKYDIVE_VOICE_NO_WORDS_HINT=0 turns it off for checks. While off, a take with sound but no words keeps listening
/// as in 0.1.48, and only the switch to an installed local model in voice mode applies.
enum NoWordsHint {
    private static let defaultOn = true

    static var on: Bool {
        switch ProcessInfo.processInfo.environment["OPENSKYDIVE_VOICE_NO_WORDS_HINT"] {
        case "1": return true
        case "0": return false
        default: return defaultOn
        }
    }
}

/// Watches an Apple speech take for speech-level microphone audio that produces no partial or utterance (issue #136):
/// tracks active speech in a sliding `windowSeconds` window, resets after `quietResetSeconds` of quiet when below
/// `minSpeechSeconds` so sparse clicks never accumulate, and triggers `due()` after `minSpeechSeconds` of speech
/// in the window and `waitSeconds` elapsed with no words.
struct SilentSpeechWatch {
    static let minSpeechSeconds: TimeInterval = 1.2
    static let waitSeconds: TimeInterval = 4.5
    static let windowSeconds: TimeInterval = 6.0
    static let quietResetSeconds: TimeInterval = 2.0
    private var samples: [(at: Date, dt: TimeInterval)] = []
    private var floor: CGFloat = 0.02
    private var firstSpeech: Date?
    private var lastSound: Date?
    private var lastSample: Date?
    private var disabled = true

    mutating func reset(enabled: Bool) {
        samples.removeAll()
        floor = 0.02
        firstSpeech = nil
        lastSound = nil
        lastSample = nil
        disabled = !enabled
    }

    mutating func noteWords() { disabled = true }

    mutating func hadSpeech(at now: Date = Date()) -> Bool {
        guard !disabled else { return false }
        prune(at: now)
        return windowSpeech() >= Self.minSpeechSeconds
    }

    mutating func hear(_ level: CGFloat, at now: Date = Date()) {
        guard !disabled else { return }
        prune(at: now)
        floor = level < floor ? level : floor + (level - floor) * 0.002
        if level > max(0.08, floor * 3) {
            if firstSpeech == nil { firstSpeech = now }
            lastSound = now
            if let prev = lastSample {
                let dt = now.timeIntervalSince(prev)
                if dt > 0, dt <= 0.5 { samples.append((now, dt)) }
            }
        } else if let last = lastSound, now.timeIntervalSince(last) >= Self.quietResetSeconds, windowSpeech() < Self.minSpeechSeconds {
            samples.removeAll()
            firstSpeech = nil
            lastSound = nil
        }
        lastSample = now
    }

    mutating func due(at now: Date = Date()) -> TimeInterval? {
        guard !disabled else { return nil }
        prune(at: now)
        if samples.isEmpty { firstSpeech = nil; return nil }
        if let last = lastSound, now.timeIntervalSince(last) >= Self.quietResetSeconds, windowSpeech() < Self.minSpeechSeconds {
            samples.removeAll()
            firstSpeech = nil
            lastSound = nil
            return nil
        }
        guard let start = firstSpeech, windowSpeech() >= Self.minSpeechSeconds else { return nil }
        let elapsed = now.timeIntervalSince(start)
        return elapsed >= Self.waitSeconds ? elapsed : nil
    }

    private mutating func prune(at now: Date) {
        samples.removeAll { now.timeIntervalSince($0.at) > Self.windowSeconds }
        if samples.isEmpty, lastSound == nil || now.timeIntervalSince(lastSound!) >= Self.quietResetSeconds {
            firstSpeech = nil
        }
    }

    private func windowSpeech() -> TimeInterval { samples.reduce(0) { $0 + $1.dt } }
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
    static func logLine(_ line: String) { note(line) }

    static func note(_ line: String) {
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

    /// Joins segments: after one that ends in punctuation, a space between two Latin words or numbers and nothing
    /// between Chinese ones; after one without (a local model or dictation may write none), a comma, so the service
    /// still sees each segment as a clause: "退出" then "你好" sent as "退出你好" is no exit (src/agent/exitcmd.js).
    static func join(_ parts: [String]) -> String {
        parts.reduce("") { acc, next in
            guard let a = acc.last, let b = next.first else { return acc + next }
            let latin: (Character) -> Bool = { $0.isASCII && ($0.isLetter || $0.isNumber || ",.?!;:".contains($0)) }
            let ends = "，,。.!！?？；;、:：".contains(a)
            return acc + (ends ? (latin(a) && latin(b) ? " " : "") : (latin(a) && latin(b) ? ", " : "，")) + next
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
