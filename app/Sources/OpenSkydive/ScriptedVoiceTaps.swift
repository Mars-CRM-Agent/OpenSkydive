// OPENSKYDIVE_VOICE_TAPS="8,34" (scripted end-to-end checks only, like OPENSKYDIVE_VOICE_FILE): seconds after
// scripted voice mode starts at which the bar acts as on a tap of the voice key, so a check can end a take while it
// listens or start a second one after the first ended. A test build has no Input Monitoring grant of its own, so a
// real key press never reaches it. Off when the variable is not set.
import Foundation

enum ScriptedVoiceTaps {
    static func schedule(_ tap: @escaping () -> Void) {
        guard let raw = ProcessInfo.processInfo.environment["OPENSKYDIVE_VOICE_TAPS"] else { return }
        for seconds in raw.split(separator: ",").compactMap({ Double($0.trimmingCharacters(in: .whitespaces)) }) {
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) {
                NSLog("OpenSkydive: scripted voice-key tap at %.1f s", seconds)
                tap()
            }
        }
    }
}
