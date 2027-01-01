// Onboarding page 4: the first task, by voice. One example that works on any Mac, with a Try that runs it as
// text, then the user's own task in their own app (OnboardingOwnTask: a field and fill-in templates); a big mic
// button (or the voice key from any app) takes one spoken sentence and runs it as that own task. On a Mac
// without a microphone the mic button gives way to a field to type a task, so the page never dead-ends.
// The logic lives in OnboardingVoiceModel. Same flow and copy as app-win Onboarding/OnboardingVoicePage.cs.
import SwiftUI

struct VoicePage: View {
    @ObservedObject var settings: AppSettings
    var signIn: () -> Void
    var permissions: () -> Void
    var next: () -> Void
    @StateObject private var model = OnboardingVoiceModel()
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    private var voiceKey: String { (VoiceKey(rawValue: settings.voiceKey) ?? .standard).symbol }
    private var prompts: [(String, String)] {
        [(String(ui: "Open Calculator and compute 128 times 36"), String(ui: "macOS Calculator"))]
    }

    var body: some View {
        VStack(spacing: 0) {
            OnbHeader(title: String(ui: "Try your first voice task"),
                      subtitle: String(ui: "Click the mic button below — or press \(voiceKey) anywhere — speak one sentence, and watch OpenSkydive do it."))
            Spacer(minLength: 16)
            HStack(alignment: .center, spacing: 36) {
                examples.frame(width: 410)
                OnbCard(padding: 24) { card }
            }
            Spacer(minLength: 16)
            HStack {
                SecondaryLink(title: String(ui: "Skip demo"), fill: false, action: next).fixedSize()
                Spacer()
                OnbPrimaryButton(title: String(ui: "Next"), action: next)
            }
        }
        .padding(.top, 60)
        .padding(.horizontal, 48)
        .padding(.bottom, 32)
        .onAppear { model.start() }
        .onDisappear { model.stop() }
    }

    private var examples: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Watch it once first: in 10–20 seconds it opens Calculator and works out the answer. No need to stop it.")
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(prompts, id: \.0) { prompt, sub in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: "“\(prompt)”").font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(sub).font(.system(size: 11)).foregroundStyle(Onb.secondary)
                    }
                    Spacer(minLength: 0)
                    ActionPill(title: String(ui: "Try"), accent: false) { model.run(prompt, kind: .example) }
                        .disabled(model.running)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 14)
                    .fill(Onb.surfaceFill(0.11, reduceTransparency: reduceTransparency, highContrast: contrast == .increased)))
            }
            OwnTaskSection(model: model).padding(.top, 8)
            Text("Mars Voice bills only while listening: about 0.012 credits/sec in Chinese and English, about 0.08 in Japanese, Korean and Thai. Listening stops automatically when you finish or after 12 s of silence.")
                .font(.system(size: 11)).foregroundStyle(Onb.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.leading, 2).padding(.top, 4)
        }
    }

    @ViewBuilder private var card: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                TrialPill(title: model.engineName, symbol: "waveform")
                if !voiceKey.isEmpty { KeyChip(keys: [voiceKey]).fixedSize() }
            }
            if model.hasMicrophone { micButton } else { typeField }
            if model.listening { LevelBars(level: model.level) }
            Text(model.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(titleColor)
                .fixedSize(horizontal: false, vertical: true)
            Text(model.detail).font(.system(size: 12)).foregroundStyle(Onb.secondary)
                .lineLimit(4).fixedSize(horizontal: false, vertical: true)
            fallbacks
        }
    }

    private var micButton: some View {
        Button { model.toggleMic() } label: {
            HStack(spacing: 10) {
                Image(systemName: model.listening ? "stop.fill" : "mic.fill").font(.system(size: 18, weight: .semibold))
                Text(model.listening ? String(ui: "Stop & send")
                     : model.succeeded ? String(ui: "Try another voice task") : String(ui: "Click to speak"))
                    .font(.system(size: 16, weight: .semibold))
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity).frame(height: 52)
            .background(Capsule().fill(model.listening ? Onb.accent.opacity(0.5) : Color.white.opacity(0.1)))
            .overlay(Capsule().strokeBorder(Color.white.opacity(0.18)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(model.running && !model.listening)
    }

    /// No microphone on this Mac: type the task instead.
    private var typeField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("No microphone detected. Connect one for voice, or type a task here.")
                .font(.system(size: 12)).foregroundStyle(Onb.accent).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                TextField(String(ui: "Type a task…"), text: $model.typed)
                    .textFieldStyle(.plain).font(.system(size: 14))
                    .padding(.horizontal, 14).frame(height: 40)
                    .background(Capsule().fill(Color.white.opacity(0.08)))
                    .overlay(Capsule().strokeBorder(Color.white.opacity(0.14)))
                    .onSubmit(send)
                ActionPill(title: String(ui: "Run"), action: send)
                    .disabled(model.running || model.typed.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
    }

    private func send() {
        let task = model.typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !task.isEmpty else { return }
        model.run(task, kind: .own, typed: true)
    }

    @ViewBuilder private var fallbacks: some View {
        switch model.fallback {
        case .none: EmptyView()
        case .microphone:
            HStack(spacing: 8) {
                ActionPill(title: String(ui: "Open Microphone settings")) { Permission.microphone.openSettings() }
                ActionPill(title: String(ui: "Run example by text"), accent: false) { model.run(prompts[0].0, kind: .example) }
            }
        case .signIn: ActionPill(title: String(ui: "Go to Sign in"), action: signIn)
        case .permissions: ActionPill(title: String(ui: "Allow access"), action: permissions)
        case .retry(let task): ActionPill(title: String(ui: "Retry")) { model.retry(task) }
        }
    }

    private var titleColor: Color {
        switch model.tone {
        case .plain: return .white
        case .working: return .white
        case .done: return OnbStatus.green
        case .warn: return Onb.accent
        }
    }
}

/// Five bars that follow the microphone level while a take is open.
struct LevelBars: View {
    let level: CGFloat

    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<5, id: \.self) { i in
                let weight: CGFloat = [0.55, 0.8, 1, 0.8, 0.55][i]
                Capsule().fill(Onb.ember)
                    .frame(width: 6, height: 8 + 26 * min(1, max(0.12, level * 3)) * weight)
            }
        }
        .frame(maxWidth: .infinity).frame(height: 36)
        .animation(.easeOut(duration: 0.1), value: level)
    }
}
