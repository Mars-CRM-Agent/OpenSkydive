// Onboarding page 2: choose how to start. Convenient signs in for the hosted model (OnboardingAccount); Geek runs
// a model the user deploys and connects (OnboardingGeek). The pick is saved (AppSettings.edition) and can be changed
// with Back (top left) on the next page. Same layout and copy as Windows (app-win Onboarding/OnboardingEditionPage.cs) and the
// Figma OB flow ("01 体验选择").
import SwiftUI

enum Edition: String {
    case convenient, geek

    var title: String { self == .geek ? String(ui: "Geek edition") : String(ui: "Convenient edition") }
}

struct EditionPage: View {
    var choose: (Edition) -> Void
    @ObservedObject var settings: AppSettings

    var body: some View {
        VStack(spacing: 0) {
            OnbHeader(title: String(ui: "How do you want to start?"),
                      subtitle: String(ui: "Pick one. You can come back and switch at any time."))
            HStack(alignment: .top, spacing: 24) {
                EditionCard(edition: .convenient, chosen: settings.edition,
                            summary: String(ui: "The model and voice are ready for you: sign in and start. Nothing to install."),
                            examples: [String(ui: "Open Calculator and multiply 1024 by 1024"),
                                       String(ui: "In Notes, write: Hello OpenSkydive"),
                                       String(ui: "Rename the screenshots on my desktop by date")],
                            next: String(ui: "Next: sign in"), action: { choose(.convenient) })
                EditionCard(edition: .geek, chosen: settings.edition,
                            summary: String(ui: "Needs a local model or a relay that you deploy and connect yourself. No sign-in needed."),
                            examples: [String(ui: "Run Qwen on this Mac with oMLX or Ollama"),
                                       String(ui: "Use your own relay (中转站) or API key"),
                                       String(ui: "Let Claude Code or Codex drive any app over MCP")],
                            next: String(ui: "Next: connect your model"), action: { choose(.geek) })
            }
            .padding(.top, 28)
            Spacer(minLength: 0)
        }
        .padding(.top, 60)
        .padding(.horizontal, 48)
        .padding(.bottom, 28)
    }
}

/// One edition: its name, a line on what it needs, three things to ask it for and where the pick leads.
struct EditionCard: View {
    let edition: Edition
    let chosen: Edition?
    let summary: String
    let examples: [String]
    let next: String
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(edition.title).font(.system(size: 26, weight: .bold)).foregroundStyle(.white)
                    if chosen == edition { EditionTag(title: String(ui: "Current")) }
                    Spacer()
                    Image(systemName: "arrow.right").font(.system(size: 17, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 44, height: 44).background(Circle().fill(Onb.accent))
                }
                Text(summary).font(.system(size: 14)).foregroundStyle(Onb.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Examples").font(.system(size: 12, weight: .semibold)).foregroundStyle(Onb.secondary).padding(.top, 2)
                ForEach(examples, id: \.self) { ExampleStrip(text: $0) }
                Text(next).font(.system(size: 13, weight: .semibold)).foregroundStyle(Onb.accent)
            }
            .padding(24)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(hover ? 0.1 : 0.07)))
            .overlay(RoundedRectangle(cornerRadius: 18)
                .strokeBorder(chosen == edition ? Onb.accent.opacity(0.8) : Color.white.opacity(0.1), lineWidth: chosen == edition ? 1.5 : 1))
            .contentShape(RoundedRectangle(cornerRadius: 18))
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityIdentifier("edition-\(edition.rawValue)")
    }
}

/// A quoted example of what to ask, as in the Figma "用途示例" strip.
struct ExampleStrip: View {
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(verbatim: "“").font(.system(size: 15, weight: .bold)).foregroundStyle(Onb.accent)
            Text(text).font(.system(size: 13)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.85)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .frame(height: 34)
        .background(RoundedRectangle(cornerRadius: 9).fill(Color.white.opacity(0.06)))
    }
}

/// A small neutral tag: "Geek edition" beside a feature the user sets up, "Current" on the chosen edition.
struct EditionTag: View {
    let title: String

    var body: some View {
        Text(title).font(.system(size: 11, weight: .semibold)).foregroundStyle(.white)
            .padding(.horizontal, 8).frame(height: 20)
            .background(Capsule().fill(Color.white.opacity(0.12)))
            .overlay(Capsule().strokeBorder(Color.white.opacity(0.18)))
            .fixedSize()
    }
}
