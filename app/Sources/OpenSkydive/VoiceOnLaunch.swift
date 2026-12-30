// Settings > Voice, "Start voice mode when OpenSkydive opens" (off by default): when the app opens, at login too
// (LoginItem), voice mode starts the way a voice-key tap starts it, once the service answers /health (Mars Voice
// and local models stream through it). Once per launch; never for a scripted launch, a Mac without a microphone,
// or before onboarding and the required permissions are done. What a tap meets (signed out, no microphone access,
// no credits, offline) is handled the way a tap handles it. Mars Voice bills nothing until its gate hears speech
// (src/voice/gate.js); realtime audio started this way opens Gemini Live only on speech (src/agent/listen-wait.js).
// It stops after 5 minutes without an accepted command (VoiceIdleClock).
import Foundation

extension AppDelegate {
    func startVoiceOnLaunch() {
        guard settings.voiceOnLaunch, settings.onboardingDone, Permissions.requiredGranted, SpeechInput.hasAudioInput else { return }
        let health = supervisor.baseURL.appendingPathComponent("health")
        Task { @MainActor [weak self] in
            for _ in 0..<60 {
                if let (_, r) = try? await URLSession.shared.data(from: health), (r as? HTTPURLResponse)?.statusCode == 200 { break }
                try? await Task.sleep(nanoseconds: 500_000_000)
            }
            guard let hud = self?.hud, !hud.model.isListening, hud.model.phase != .running, hud.model.consent == nil else { return }
            NSLog("OpenSkydive: voice mode on launch")
            hud.model.voice.startsUnasked = true
            hud.tapVoiceKey()
        }
    }
}
