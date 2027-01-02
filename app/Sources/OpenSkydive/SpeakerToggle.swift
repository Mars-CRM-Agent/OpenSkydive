// The command bar's speaker button: spoken feedback on or off (HUDModel+Speech), remembered as the Settings > Voice
// toggle it mirrors. It watches the settings itself, so saying "别说话了" flips the icon too.
import SwiftUI

struct SpeakerToggle: View {
    let model: HUDModel
    @ObservedObject var settings: AppSettings
    @EnvironmentObject private var tone: BackdropTone

    var body: some View {
        Button(action: model.toggleVoiceFeedback) {
            Image(systemName: settings.speakReplies ? "speaker.wave.2" : "speaker.slash").lightInk(tone).pillDisc()
        }
        .buttonStyle(.plain)
        .help(settings.speakReplies ? "Voice feedback is on: click to mute" : "Voice feedback is off: click to turn it on")
        .fixedSize()
        .layoutPriority(2) // never squeezed out by the status capsule while the service starts
        .accessibilityIdentifier("voiceFeedbackToggle")
    }
}
