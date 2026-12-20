// First-run onboarding: six pages under pager dashes on a dark, warm stage, the same flow as Windows
// (app-win Onboarding/OnboardingWindow.cs): what OpenSkydive does (OnboardingWelcome), the edition to start with
// (OnboardingEdition), then by that edition sign in for the free trial (OnboardingAccount) or connect your own model
// (OnboardingGeek), the macOS approvals (OnboardingPermissions), a first task by voice
// (OnboardingVoice) and the keys that call it (OnboardingShortcuts). Connecting an MCP agent is an advanced
// link on the last page, not a step. Back (top left, from the second page on) goes one page back, so the
// edition can be picked again; the setup page follows the edition saved last.
import SwiftUI

struct OnboardingView: View {
    static let pageCount = 6
    enum Page {
        static let welcome = 0, edition = 1, setup = 2, permissions = 3, voice = 4, shortcuts = 5
    }
    var onFinish: () -> Void
    /// Ends onboarding and opens Settings on a pane (a plan to choose, the MCP agents).
    var openSettings: (SettingsPane) -> Void
    @State private var page: Int
    @StateObject private var status = PermissionStatus()
    @ObservedObject private var settings = AppSettings.shared

    init(startPage: Int = 0, onFinish: @escaping () -> Void, openSettings: @escaping (SettingsPane) -> Void = { _ in }) {
        self.onFinish = onFinish
        self.openSettings = openSettings
        _page = State(initialValue: min(max(0, startPage), Self.pageCount - 1))
    }

    var body: some View {
        ZStack(alignment: .top) {
            OnboardingBackdrop(page: page)
            Group {
                switch page {
                case Page.welcome: WelcomePage(next: next)
                case Page.edition: EditionPage(choose: choose, settings: settings)
                case Page.setup where settings.edition == .geek:
                    GeekPage(next: next, openModelSettings: { openSettings(.model) })
                case Page.setup:
                    AccountPage(next: next, choosePlan: { openSettings(.account) }, useOwnModel: { choose(.geek) })
                case Page.permissions: PermissionsPage(status: status, next: next)
                case Page.voice:
                    VoicePage(settings: settings, signIn: { choose(.convenient) }, permissions: { go(Page.permissions) }, next: next)
                default: ShortcutsPage(settings: settings, finish: onFinish, connectAgent: { openSettings(.agents) })
                }
            }
            .id("\(page)-\(settings.edition?.rawValue ?? "")")
            .transition(.asymmetric(insertion: .opacity.combined(with: .offset(x: 48)),
                                    removal: .opacity.combined(with: .offset(x: -48))))
            PagerDashes(count: Self.pageCount, page: $page).padding(.top, 18)
            if page > 0 {
                HStack {
                    OnbBackButton { go(page - 1) }
                    Spacer()
                }
                .padding(.leading, 86)
                .frame(width: Onb.size.width, alignment: .leading)
                .padding(.top, 12)
            }
        }
        .frame(width: Onb.size.width, height: Onb.size.height)
        .environment(\.colorScheme, .dark)
        .onAppear { status.start() }
        .onDisappear { status.stop() }
        .onChange(of: page) { _, next in
            if !settings.onboardingDone { settings.onboardingPage = next }
        }
    }

    /// Saves the edition and shows its setup page: sign-in for Convenient, connect a model for Geek.
    private func choose(_ edition: Edition) {
        withAnimation(.easeInOut(duration: 0.45)) {
            settings.edition = edition
            page = Page.setup
        }
    }

    private func next() { go(min(page + 1, Self.pageCount - 1)) }

    private func go(_ target: Int) {
        withAnimation(.easeInOut(duration: 0.45)) { page = target }
    }
}
