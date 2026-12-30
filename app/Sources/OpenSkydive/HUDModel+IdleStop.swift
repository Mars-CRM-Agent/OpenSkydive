// Stops voice mode the app started by itself once VoiceIdleClock runs out, the way Esc ends it: nothing it heard in
// that time was an accepted command, so nothing is sent.
import Foundation

extension HUDModel {
    func watchUnaskedVoice() {
        let limit = VoiceIdleClock.limit()
        var clock = VoiceIdleClock(limit: limit, now: Date())
        voice.idleWatch?.cancel()
        voice.idleWatch = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self, self.isListening, self.voice.waitsForSpeech else { return }
                if clock.tick(now: Date(), busy: self.phase == .running || self.phase == .queued) {
                    NSLog("OpenSkydive: voice mode started at launch stopped after %d s without a command", Int(limit))
                    self.endVoice(send: false)
                    return
                }
            }
        }
    }
}
