// Realtime audio in the command bar (LiveAudio.swift): the service hears the user and starts, steers or stops the
// run itself, and the bar follows as if the words had been typed: a started run is shown from its first event, a
// steer as a steer, a stop as a stop. The words themselves only show in the listening line.
import Foundation

extension HUDModel {
    func liveEvent(_ event: LiveAudioEvent) {
        switch event {
        case .heard(let text):
            listeningLanguage = String(ui: "Heard: \(text)")
        case .ignored(let text):
            listeningLanguage = String(ui: "Not for me: \(text)")
        case .dispatch(let action, let text, _):
            let said = text ?? ""
            switch action {
            case "start":
                listeningLanguage = String(ui: "Sent: \(said)")
                begin(String(ui: "Planning…"))
            case "continue":
                listeningLanguage = String(ui: "Sent: \(said)")
                begin(String(ui: "Continuing: \(said)"))
            case "steer":
                listeningLanguage = String(ui: "Sent: \(said)")
                guard phase == .running else { return } // a run the bar did not start: nothing to update
                activity = String(ui: "Steering: \(said)")
                note(activity)
                onSteered?()
            case "stop":
                listeningLanguage = String(ui: "Stopped")
                stopRun()
            case "exit", "quit":
                exitVoice(quitApp: action == "quit")
            default:
                break
            }
        case .started(let id):
            started(id)
        case .refused(let message, let code):
            // As for a typed task: a missing approval opens Settings > Permissions; voice goes on.
            activity = message
            guard code == "permission" else { return }
            offersPermissions = true
            if phase != .running { phase = .failed(message) }
            openPermissions?()
        }
    }
}
