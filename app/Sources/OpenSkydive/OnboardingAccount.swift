// Onboarding page 3 for the Convenient edition (OnboardingEdition): sign in with MarsDataAI for the 30-day,
// 2,000-credit free trial, which brings the hosted
// model (Mars-2.0 Flare) and Mars Voice, so OpenSkydive works out of the box with no API key or external agent.
// "Use my own model" switches to the Geek edition (OnboardingGeek); Back (top left) returns to the edition choice.
// Same flow and copy as the Windows page
// (app-win Onboarding/OnboardingAccountPage.cs).
import SwiftUI

@MainActor
final class OnboardingAccountModel: ObservableObject {
    static let returnedNotification = Notification.Name("OpenSkydiveOnboardingAccountReturned")
    @Published var status = AccountStatus()
    @Published var loading = true
    @Published var waiting = false
    @Published var error: String?
    private let client = AccountClient(base: URL(string: "http://127.0.0.1:\(AppSettings.shared.servicePort)")!)

    func load() async {
        loading = true
        error = nil
        do {
            status = try await client.status()
            if status.signedIn, let fresh = try? await client.refresh() { status = fresh }
            if status.signedIn { MarsVoice.shared.update(status) }
        } catch {
            self.error = error.localizedDescription
        }
        loading = false
    }

    /// Opens the browser sign-in and polls the service until it reports the account (10 minutes at most).
    func signIn() async {
        error = nil
        // Signed out may only mean the first read came while the service was starting (SignInGate).
        if await checkSignedIn() { return }
        do {
            NSWorkspace.shared.open(try await client.loginURL(returnTo: "onboarding"))
        } catch {
            self.error = error.localizedDescription
            return
        }
        waiting = true
        defer { waiting = false }
        for _ in 0..<300 where waiting {
            try? await Task.sleep(for: .seconds(2))
            guard waiting, await checkSignedIn() else { continue }
            return
        }
    }

    @discardableResult
    func checkSignedIn() async -> Bool {
        guard let s = try? await client.status(), s.signedIn else { return false }
        status = (try? await client.refresh()) ?? s
        waiting = false
        MarsVoice.shared.update(status)
        return true
    }

    var planSummary: String {
        guard let plan = status.plan else { return String(ui: "No plan") }
        let limit = status.credits?.limit.map { $0.rounded() }
        let left = limit.map { max(0, $0 - (status.credits?.used ?? 0)).rounded() }
        if plan == "trial" {
            guard let left, let limit, limit > 0 else { return String(ui: "Free trial") }
            return String(ui: "Free trial: \(Int(left)) of \(Int(limit)) credits left")
        }
        guard let left, let limit, limit > 0 else { return plan }
        return String(ui: "\(plan) plan: \(Int(left)) of \(Int(limit)) credits left")
    }
}

struct AccountPage: View {
    var next: () -> Void
    var choosePlan: () -> Void
    /// Switches to the Geek edition: connect a local model or a relay instead of signing in.
    var useOwnModel: () -> Void
    @StateObject private var model = OnboardingAccountModel()
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        HStack(alignment: .center, spacing: 48) {
            benefits.frame(width: 440, height: 420)
            VStack(alignment: .leading, spacing: 0) {
                OnbColumnHeader(title: String(ui: "Sign in to start free"),
                                subtitle: String(ui: "Sign in with MarsDataAI to unlock hosted models and voice control right away — no API key or external agent needed."))
                OnbCard { statusBody }.padding(.top, 22)
                Spacer(minLength: 16)
                footer
            }
            .frame(width: 450)
        }
        .padding(.top, 64)
        .padding(.horizontal, 48)
        .padding(.bottom, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task { await model.load() }
        .onReceive(NotificationCenter.default.publisher(for: OnboardingAccountModel.returnedNotification)) { _ in
            Task { await model.checkSignedIn() }
        }
        .onDisappear { model.waiting = false }
    }

    private var benefits: some View {
        VStack(alignment: .leading, spacing: 18) {
            TrialPill(title: String(ui: "Free for new accounts"))
            BenefitRow(symbol: "gift", title: String(ui: "30-day free trial · 2,000 credits"),
                       detail: String(ui: "New accounts get 2,000 free credits for the hosted models, for 30 days. No payment needed."))
            BenefitRow(symbol: "sparkles", title: String(ui: "Hosted model ready (Mars-2.0 Flare)"),
                       detail: String(ui: "Works out of the box across Mac apps without setting up Claude Code, Codex or API keys."))
            BenefitRow(symbol: "mic", title: String(ui: "Mars Voice included"),
                       detail: String(ui: "Real-time speech recognition, billed only while listening: about 0.012 credits/sec in Chinese and English, about 0.08 in Japanese, Korean and Thai."))
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18)
            .fill(Onb.surfaceFill(0.12, reduceTransparency: reduceTransparency, highContrast: contrast == .increased)))
    }

    @ViewBuilder private var statusBody: some View {
        VStack(alignment: .leading, spacing: 10) {
            if model.loading {
                Text("Checking account status…").font(.system(size: 14)).foregroundStyle(Onb.secondary)
            } else if model.status.signedIn {
                Label(model.status.email ?? String(ui: "Signed in"), systemImage: "checkmark.circle.fill")
                    .font(.system(size: 15, weight: .semibold))
                Text(model.planSummary).font(.system(size: 13)).foregroundStyle(OnbStatus.green)
                if model.status.hostedModel == nil {
                    Text("Your trial has ended and no paid plan is active. Choose a plan to use hosted models and Mars Voice.")
                        .font(.system(size: 12)).foregroundStyle(Onb.accent).fixedSize(horizontal: false, vertical: true)
                    ActionPill(title: String(ui: "Choose a plan"), action: choosePlan)
                } else {
                    Text("Hosted model and Mars Voice are ready. Click Continue to verify your microphone.")
                        .font(.system(size: 12)).foregroundStyle(Onb.secondary).fixedSize(horizontal: false, vertical: true)
                }
            } else if model.waiting {
                Text("Finish signing in in your browser").font(.system(size: 15, weight: .semibold))
                Text("Approve the connection in your browser and this window will update automatically.")
                    .font(.system(size: 12)).foregroundStyle(Onb.secondary).fixedSize(horizontal: false, vertical: true)
                ActionPill(title: String(ui: "Cancel"), accent: false) { model.waiting = false }
            } else {
                Text("Not signed in yet").font(.system(size: 15, weight: .semibold))
                Text("New accounts get 2,000 free credits for the hosted models, for 30 days. No payment needed: sign in and start.")
                    .font(.system(size: 12)).foregroundStyle(Onb.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if let error = model.error {
                Text(error).font(.system(size: 12)).foregroundStyle(Onb.accent).fixedSize(horizontal: false, vertical: true)
                ActionPill(title: String(ui: "Retry")) { Task { await model.load() } }
            }
        }
    }

    @ViewBuilder private var footer: some View {
        if model.status.signedIn && !model.loading {
            OnbPrimaryButton(title: String(ui: "Continue"), wide: true, action: next)
        } else {
            OnbPrimaryButton(title: model.waiting ? String(ui: "Waiting for the browser…") : String(ui: "Sign in and start free trial"),
                             wide: true) { Task { await model.signIn() } }
                .disabled(model.waiting || model.loading)
            SecondaryLink(title: String(ui: "Use my own model instead (Geek edition)"), action: useOwnModel).padding(.top, 4)
        }
    }
}

/// One benefit of signing in: a warm symbol tile, its title and a line of detail.
struct BenefitRow: View {
    let symbol: String
    let title: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: symbol).font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                .frame(width: 40, height: 40)
                .background(RoundedRectangle(cornerRadius: 11).fill(Color.white.opacity(0.1)))
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                Text(detail).font(.system(size: 12)).foregroundStyle(Onb.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
