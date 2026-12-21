// Onboarding page 3 for the Geek edition: says plainly that this edition runs on a model the user deploys and connects
// (a local model or a relay), what that needs, where to set it up (Settings › Model, opened over onboarding) and the
// guide (docs/models.md). Back (top left) returns to the edition choice. Same copy as Windows (app-win Onboarding/OnboardingGeekPage.cs).
import SwiftUI

struct GeekPage: View {
    var next: () -> Void
    var openModelSettings: () -> Void
    static let guide = URL(string: "https://github.com/Mars-CRM-Agent/OpenSkydive/blob/main/docs/models.md")!

    var body: some View {
        HStack(alignment: .center, spacing: 48) {
            needs.frame(width: 440, height: 440)
            VStack(alignment: .leading, spacing: 0) {
                OnbColumnHeader(title: String(ui: "Connect your own model"),
                                subtitle: String(ui: "The Geek edition has no hosted model: you deploy a model and connect it yourself. OpenSkydive does not set it up for you."))
                OnbCard {
                    VStack(alignment: .leading, spacing: 14) {
                        GeekStep(number: 1, title: String(ui: "Run a model"),
                                 detail: String(ui: "A local model on this computer (Qwen4 on oMLX, Qwen2.5-VL on Ollama), or a relay (中转站) or any OpenAI- or Anthropic-format API with your key."))
                        GeekStep(number: 2, title: String(ui: "Add it in Settings › Model"),
                                 detail: String(ui: "Click Set up on a local model card, or Add a relay with its base URL, key and model."))
                        GeekStep(number: 3, title: String(ui: "Test it, then Use"),
                                 detail: String(ui: "OpenSkydive switches to it at once. You can change it there any time."))
                        HStack(spacing: 10) {
                            ActionPill(title: String(ui: "Open Model settings"), action: openModelSettings)
                            ActionPill(title: String(ui: "Read the guide"), accent: false) { NSWorkspace.shared.open(Self.guide) }
                        }
                        .padding(.top, 2)
                    }
                }
                .padding(.top, 20)
                Spacer(minLength: 14)
                OnbPrimaryButton(title: String(ui: "Continue"), wide: true, action: next)
            }
            .frame(width: 450)
        }
        .padding(.top, 64)
        .padding(.horizontal, 48)
        .padding(.bottom, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var needs: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 8) {
                Text("What you need").font(.system(size: 20, weight: .bold)).foregroundStyle(.white)
                EditionTag(title: Edition.geek.title)
            }
            BenefitRow(symbol: "eye", title: String(ui: "A model that can see the screen"),
                       detail: String(ui: "It reads screenshots to find what to click. Qwen4 and Qwen2.5-VL have ready-made cards."))
            BenefitRow(symbol: "key", title: String(ui: "Your own server or key"),
                       detail: String(ui: "A local model runs free on this computer; a relay or API bills you directly."))
            BenefitRow(symbol: "wrench.and.screwdriver", title: String(ui: "Your own deployment"),
                       detail: String(ui: "You install, run and update the model. Want it ready-made? Go back and pick the Convenient edition."))
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.07)))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Color.white.opacity(0.1)))
    }
}

/// A numbered step in the Geek setup card.
struct GeekStep: View {
    let number: Int
    let title: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(verbatim: "\(number)").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                .frame(width: 22, height: 22).background(Circle().fill(Onb.accent))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                Text(detail).font(.system(size: 12)).foregroundStyle(Onb.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
