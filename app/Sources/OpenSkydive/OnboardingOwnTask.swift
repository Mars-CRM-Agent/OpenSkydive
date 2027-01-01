// The first-task page's second part (OnboardingVoice): after the one example, the user does one task of their
// own in an app they use. A field takes the task; three fill-in templates start it with an app's name and leave
// the step to the user. The run goes through OnboardingVoiceModel as an own task, so its real end (the service's
// final event) decides success, never the Next button. Mirrors app-win Onboarding/OnboardingVoicePage.OwnTask.cs.
import SwiftUI

struct OwnTaskSection: View {
    @ObservedObject var model: OnboardingVoiceModel
    @State private var task = ""
    @FocusState private var focused: Bool

    /// Template chips: the app's name, and the start of a task in it that the user finishes.
    private var templates: [(String, String)] {
        [(String(ui: "Apple Notes"), String(ui: "Open Notes, ")),
         (String(ui: "Finder"), String(ui: "Open Finder, ")),
         (String(ui: "WeChat"), String(ui: "Open WeChat, "))]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Now your own task: for example, “Create a note in Notes and write down three things to do tomorrow.”")
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                TextField(String(ui: "Type a task…"), text: $task)
                    .textFieldStyle(.plain).font(.system(size: 14))
                    .focused($focused)
                    .padding(.horizontal, 14).frame(height: 40)
                    .background(Capsule().fill(Color.white.opacity(0.08)))
                    .overlay(Capsule().strokeBorder(focused ? Onb.accent.opacity(0.8) : Color.white.opacity(0.14)))
                    .onSubmit(send)
                    .accessibilityIdentifier("onboarding.ownTask.field")
                ActionPill(title: String(ui: "Run"), action: send)
                    .disabled(model.running || task.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("onboarding.ownTask.run")
            }
            HStack(spacing: 8) {
                ForEach(templates, id: \.0) { name, start in
                    Button { task = start; focused = true } label: {
                        Text(name).font(.system(size: 12, weight: .medium)).foregroundStyle(.white)
                            .padding(.horizontal, 10).frame(height: 26)
                            .background(Capsule().fill(Color.white.opacity(0.1)))
                            .overlay(Capsule().strokeBorder(Color.white.opacity(0.14)))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func send() {
        let text = task.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !model.running else { return }
        model.run(text, kind: .own, typed: true)
    }
}
