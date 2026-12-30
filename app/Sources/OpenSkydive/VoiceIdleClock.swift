// Voice mode the app started by itself at launch (VoiceOnLaunch) stops after 5 minutes without an accepted command:
// talk nearby keeps the speech gate busy, and each overheard sentence costs a recognizer burst and an intent check.
// A run in progress (an accepted command, spoken or typed) holds the clock, and the next 5 minutes start when it
// ends. Voice mode the user starts (voice key, waveform button) never stops this way. Foundation only, so
// test/fixtures/voice-idle-checks.swift compiles it without the app.
import Foundation

struct VoiceIdleClock {
    static let standard: TimeInterval = 300

    /// OPENSKYDIVE_LAUNCH_VOICE_IDLE_S (seconds) shortens it for end-to-end checks.
    static func limit(_ env: [String: String] = ProcessInfo.processInfo.environment) -> TimeInterval {
        if let s = env["OPENSKYDIVE_LAUNCH_VOICE_IDLE_S"].flatMap(Double.init), s > 0 { return s }
        return standard
    }

    let limit: TimeInterval
    private(set) var deadline: Date

    init(limit: TimeInterval, now: Date) {
        self.limit = limit
        deadline = now.addingTimeInterval(limit)
    }

    /// One tick; `busy` while a run is in progress. True when voice mode should stop now.
    mutating func tick(now: Date, busy: Bool) -> Bool {
        if busy { deadline = now.addingTimeInterval(limit); return false }
        return now >= deadline
    }
}
