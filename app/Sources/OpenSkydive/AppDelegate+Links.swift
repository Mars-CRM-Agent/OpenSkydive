// openskydive:// links. Every link goes through LinkInbox, so one that launches the app waits
// for applicationDidFinishLaunching (AppDelegate) before it touches the command bar.
import AppKit

extension AppDelegate {
    /// openskydive://settings (the agents' open_settings tool, a link or `open` in a shell) and
    /// openskydive://permissions and openskydive://support come to the front: the user asked for them. openskydive://bar opens the
    /// command bar like a scripted open, without taking typing from the front app; a click on it does.
    /// openskydive://scale (the agents' resize_bar tool) changes the bar's size in place (HUDScale), and
    /// openskydive://set (their change_settings tool) the language and other settings (SettingsLink).
    func application(_ application: NSApplication, open urls: [URL]) {
        handleLinks(links.receive(urls))
    }

    func handleLinks(_ urls: [URL]) {
        for url in urls where url.scheme == "openskydive" {
            switch url.host ?? url.path {
            case "settings":
                // ?pane=agents (and the other SettingsPane names) opens that pane: the service sends it when a step is missing there.
                if let name = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "pane" })?.value,
                   let pane = SettingsPane(rawValue: name), !pane.isAction { SettingsView.request(pane) }
                showSettings()
            case "permissions": showOnboarding(page: OnboardingView.Page.permissions)
            case "onboarding":
                showOnboarding(page: settings.onboardingDone ? 0 : settings.onboardingPage)
                NotificationCenter.default.post(name: OnboardingAccountModel.returnedNotification, object: nil)
            case "support": SupportWindow.shared.show()
            case "plans": PurchaseFunnel.plansOpened(AccountClient(base: supervisor.baseURL), from: .link); showPlans(activate: true)
            case "whats-new": showWhatsNew()
            case "bar", "hud": if !hud.isVisible { hud.show(takeKey: false) } // an open bar keeps its focus
            case "scale":
                let s = AppSettings.shared
                if let target = HUDScale.target(of: url, from: s.hudScale) { s.hudScale = target } else { NSLog("OpenSkydive: unusable link \(url)") }
            case "set": SettingsLink.apply(url, to: settings, model: hud.model)
            default: NSLog("OpenSkydive: unknown link \(url)")
            }
        }
    }
}
