// Checks of VoiceIdleClock.swift, compiled together with it by test/voice-idle-clock.test.js (macOS only).
import Foundation

@main struct Checks {
    static func main() {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("FAIL \(what)") } }
        let t0 = Date(timeIntervalSince1970: 1_000_000)
        func at(_ s: TimeInterval) -> Date { t0.addingTimeInterval(s) }
        check("5 minutes by default", VoiceIdleClock.limit([:]) == 300)
        check("shortened for checks", VoiceIdleClock.limit(["OPENSKYDIVE_LAUNCH_VOICE_IDLE_S": "20"]) == 20)
        check("a bad value keeps the default", VoiceIdleClock.limit(["OPENSKYDIVE_LAUNCH_VOICE_IDLE_S": "0"]) == 300)

        var quiet = VoiceIdleClock(limit: 300, now: t0)
        check("not before 5 minutes", !quiet.tick(now: at(299), busy: false))
        check("stops at 5 minutes", quiet.tick(now: at(300), busy: false))

        var run = VoiceIdleClock(limit: 300, now: t0)
        check("an accepted command at 4 min", !run.tick(now: at(240), busy: true))
        check("a long run is never cut", !run.tick(now: at(900), busy: true))
        check("5 more minutes after the run", !run.tick(now: at(1199), busy: false))
        check("then it stops", run.tick(now: at(1200), busy: false))
        print(failed == 0 ? "all checks passed" : "\(failed) failed")
        exit(failed == 0 ? 0 : 1)
    }
}
