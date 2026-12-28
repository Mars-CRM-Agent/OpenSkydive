// When the microphone heard sound, for a spoken answer to a payment question (docs/payment-consent.md): a yes counts
// only when nothing was said right before it, and text cannot tell, since it comes late and may miss a short word. The
// service hears Mars Voice and local models itself; Apple speech and Doubao run in the app, so the app tells it. The
// threshold is lower than SoundGate's: a missed "不" matters more here than a counted rustle. Same rule on Windows
// (SpokenSounds.cs), checked by test/spoken-sounds.test.js.
import CoreGraphics
import Foundation

struct SpokenSounds {
    static let keep: TimeInterval = 20 // seconds sent with an answer
    private var floor: CGFloat = 0.02
    private var lastHeard: Date?
    private var spans: [(from: Date, to: Date)] = []

    /// One microphone level (0-1) of the audio since the level before it.
    mutating func hear(_ level: CGFloat, at now: Date = Date()) {
        let from = max(lastHeard ?? now, now.addingTimeInterval(-0.2))
        lastHeard = now
        floor = level < floor ? level : floor + (level - floor) * 0.002
        guard level > max(0.06, floor * 2) else { return }
        if let last = spans.last, from.timeIntervalSince(last.to) < 0.05 { spans[spans.count - 1].to = now } else { spans.append((from, now)) }
        spans.removeAll { now.timeIntervalSince($0.to) > Self.keep }
    }

    /// [[ms ago it began, ms ago it ended], …], oldest first.
    func ago(_ now: Date = Date()) -> [[Int]] {
        spans.filter { now.timeIntervalSince($0.to) <= Self.keep }.map { span in [span.from, span.to].map { Int((now.timeIntervalSince($0) * 1000).rounded()) } }
    }
}
