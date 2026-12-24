// Menu bar item and the wiring between the service supervisor, the HUD, onboarding and settings.
import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let settings = AppSettings.shared
    let supervisor = ServiceSupervisor()
    private(set) var hud: HUDController!
    private var statusItem: NSStatusItem!
    private var onboarding: NSWindow?
    private var settingsWindow: NSWindow?
    private var whatsNewWindow: NSWindow?
    private let hotkeys = HotkeyCenter()
    private let sigterm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)

    func applicationDidFinishLaunching(_ note: Notification) {
        hud = HUDController(settings: settings, supervisor: supervisor)
        hud.onOpenSettings = { [weak self] in self?.showSettings() }
        hud.model.openPermissions = { [weak self] in self?.showOnboarding(page: OnboardingView.Page.permissions) }
        // SIGTERM (kill, launchd, logout) goes through terminate so an owned service is stopped too.
        signal(SIGTERM, SIG_IGN)
        sigterm.setEventHandler { NSApp.terminate(nil) }
        sigterm.resume()
        installStatusItem()
        DockTile.show(open: false)
        MainMenu.install(target: self)
        supervisor.start()
        MarsVoice.shared.start()
        CreditsWatch.shared.openPlans = { [weak self] in self?.showPlans(activate: true) }
        if !scripted { CreditsWatch.shared.start(base: supervisor.baseURL) }
        // A scripted launch (a screenshot or check, maybe of a copy outside /Applications) leaves the login item alone.
        if !scripted { LoginItem.apply(); NoticeCenter.shared.start(base: supervisor.baseURL) }
        PairWindow.shared.install()
        if !scripted { PairedBar.shared.start(base: supervisor.baseURL, hud: hud) } // paired apps (docs/clients/pairing.md)
        registerHotkeys()
        UpdateCheck.shared.onPrepareQuit = { [weak self] in self?.supervisor.stopOwnedService() }
        UpdateCheck.shared.start(resultPath: launchOption("--update-result"))
        NotificationCenter.default.addObserver(forName: UpdateCheck.stateChanged, object: nil, queue: .main) { _ in
            Task { @MainActor in MainMenu.refreshUpdateItem() }
        }
        NotificationCenter.default.addObserver(forName: AppSettings.hotkeysChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.registerHotkeys() }
        }
        NotificationCenter.default.addObserver(forName: AppLanguage.changed, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.languageChanged() }
        }
        if let instruction = launchOption("--run") {
            // Scripted end-to-end check: type an instruction into the command bar and send it.
            hud.show(takeKey: false)
            hud.model.text = instruction
            hud.model.submit()
            writeWindowList(surface: "run")
            for (delay, next) in Self.later(launchOption("--then")) {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    self?.hud.show(takeKey: false)
                    guard !next.isEmpty else { return } // "30:" only opens the bar
                    self?.hud.model.text = next
                    self?.hud.model.submit()
                }
            }
        } else if arguments.contains("--voice") {
            // Scripted end-to-end check: voice mode, fed from OPENSKYDIVE_VOICE_FILE instead of the microphone.
            // Voice engines that stream through the service (Mars Voice, local models) need it up first.
            hud.show(takeKey: false)
            let base = supervisor.baseURL, model = hud.model
            Task { @MainActor in
                for _ in 0..<60 {
                    if let (_, r) = try? await URLSession.shared.data(from: base.appendingPathComponent("health")),
                       (r as? HTTPURLResponse)?.statusCode == 200 { break }
                    try? await Task.sleep(nanoseconds: 500_000_000)
                }
                model.startVoice(continuous: true)
            }
            writeWindowList(surface: "voice")
        } else if let surface = launchOption("--show") {
            show(surface: surface)
        } else if !settings.onboardingDone || !Permissions.requiredGranted {
            showOnboarding(activate: false, page: settings.onboardingDone ? OnboardingView.Page.permissions : settings.onboardingPage)
        } else if WhatsNewFeed.hasUnseen {
            // Once per release, after onboarding: what changed since the last one this user saw.
            showWhatsNew(activate: false)
        }
    }

    private var scripted: Bool { ["--run", "--voice", "--show"].contains(where: arguments.contains) }

    /// A click on the Dock tile toggles the command bar, which flies up out of the tile and back into it.
    /// The anchor is the tile itself; the pointer location stands in when the Dock cannot be read.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if onboarding?.isVisible != true && settingsWindow?.isVisible != true {
            hud.dockClicked(at: PanelFlight.dockTileCentre() ?? NSEvent.mouseLocation)
        }
        return true
    }

    /// openskydive://settings (the agents' open_settings tool, a link or `open` in a shell) and
    /// openskydive://permissions and openskydive://support come to the front: the user asked for them. openskydive://bar opens the
    /// command bar like a scripted open, without taking typing from the front app; a click on it does.
    /// openskydive://scale (the agents' resize_bar tool) changes the bar's size in place (HUDScale), and
    /// openskydive://set (their change_settings tool) the language and other settings (SettingsLink).
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.scheme == "openskydive" {
            switch url.host ?? url.path {
            case "settings": showSettings()
            case "permissions": showOnboarding(page: OnboardingView.Page.permissions)
            case "onboarding":
                showOnboarding(page: settings.onboardingDone ? 0 : settings.onboardingPage)
                NotificationCenter.default.post(name: OnboardingAccountModel.returnedNotification, object: nil)
            case "support": SupportWindow.shared.show()
            case "plans": showPlans(activate: true)
            case "whats-new": showWhatsNew()
            case "bar", "hud": openBarLink(url)
            case "scale":
                let s = AppSettings.shared
                if let target = HUDScale.target(of: url, from: s.hudScale) { s.hudScale = target } else { NSLog("OpenSkydive: unusable link \(url)") }
            case "set": SettingsLink.apply(url, to: settings, model: hud.model)
            default: NSLog("OpenSkydive: unknown link \(url)")
            }
        }
    }

    func applicationWillTerminate(_ note: Notification) {
        supervisor.stopOwnedService()
        UpdateCheck.shared.applyOnQuit()
    }

    /// openskydive://bar?prefill=<text>&focus=1 brings the bar forward with the text filled in. A link never starts
    /// listening and never sends (docs/clients/pairing.md); without focus=1 an open bar keeps its focus.
    func openBarLink(_ url: URL) {
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let prefill = q.first(where: { $0.name == "prefill" })?.value, !prefill.isEmpty { hud.model.text = String(prefill.prefix(2000)) }
        let focus = q.first(where: { $0.name == "focus" })?.value == "1"
        if focus { hud.show(takeKey: true, listen: false) } else if !hud.isVisible { hud.show(takeKey: false) }
    }

    // MARK: Surfaces

    func show(surface: String) {
        // --appearance light|dark: scripted captures of both themes without switching the system appearance.
        if let a = launchOption("--appearance") { NSApp.appearance = NSAppearance(named: a == "light" ? .aqua : .darkAqua) }
        switch surface {
        case "onboarding": showOnboarding(activate: false, page: Int(launchOption("--onboarding-page") ?? "") ?? 0)
        case "settings": showSettings(activate: false)
        case "whatsnew", "whats-new": showWhatsNew(activate: false)
        case "hud": hud.show(takeKey: false)
        case "support": SupportWindow.shared.show(activate: false)
        case "update": UpdateCheck.shared.previewBanner()
        case "listening": hud.show(takeKey: false); hud.model.previewListening()
        case "running": hud.show(takeKey: false); hud.model.previewRunning()
        case "failed": hud.show(takeKey: false); hud.model.previewFailed()
        case "tasks": hud.show(takeKey: false); hud.model.previewTasks()
        case "account": SettingsView.request(.account); showSettings(activate: false)
        case "shortcuts": SettingsView.request(.shortcuts); showSettings(activate: false)
        case "model": SettingsView.request(.model); showSettings(activate: false)
        case "voice": SettingsView.request(.voice); showSettings(activate: false)
        case "plans": showPlans()
        case "credits": hud.show(takeKey: false); CreditsWatch.shared.preview()
        case "credits-live": CreditsWatch.shared.start(base: supervisor.baseURL); hud.show(takeKey: false)
        case "notice": NoticeCenter.shared.start(base: supervisor.baseURL); Task { await NoticeCenter.shared.check(activate: false) }
        case "typing", "steer", "stopped", "finished", "output", "thinking", "nomodel", "permission": hud.show(takeKey: false); hud.model.preview(surface)
        case "companion": hud.companion.preview()
        case "pair": // In front (as a real request comes), so the capture shows Deny as the default button.
            PairWindow.shared.present(.init(id: "preview", clientName: "Mars", code: "482913", expires: .distantFuture, scopes: launchOption("--pair-scopes")?.split(separator: ",").map(String.init) ?? ["ui.command_bar", "account.handoff", "agent.task", "events"]), activate: true, decide: false)
        case "paired":
            PairedAppsSection.sample = [PairedApp(id: "pair_preview", name: "Mars", platform: "mac", scopes: ["ui.command_bar", "account.handoff", "agent.task", "events"], created: "2026-12-23")]
            SettingsView.request(.agents); showSettings(activate: false)
        case "draghelper":
            NSWorkspace.shared.open(Permission.accessibility.settingsURL, configuration: Self.background)
            DragHelper.shared.present(for: .accessibility)
        default: NSLog("OpenSkydive: unknown surface \(surface)")
        }
        writeWindowList(surface: surface)
    }

    /// Opens onboarding on `page` (OnboardingView.Page: welcome, account, permissions, voice, shortcuts); an open
    /// window keeps its page.
    /// Finishing it opens the command bar, ready for the first task; the MCP-agent link finishes it and opens
    /// Settings › Agents instead, and choosing a plan opens Settings › Account over it.
    func showOnboarding(activate: Bool = true, page: Int = 0) {
        if onboarding?.isVisible != true {
            let view = OnboardingView(startPage: page, onFinish: { [weak self] in
                self?.finishOnboarding()
                self?.hud.show()
            }, openSettings: { [weak self] pane in
                if pane == .agents { self?.finishOnboarding() }
                SettingsView.request(pane)
                self?.showSettings()
            })
            if let w = onboarding {
                w.contentView = NSHostingView(rootView: LocalizedRoot { view })
            } else {
                let w = makeWindow(title: String(ui: "Welcome to OpenSkydive"), view: view, size: Onb.size)
                w.titleVisibility = .hidden
                w.isMovableByWindowBackground = true
                w.backgroundColor = NSColor(white: 0.04, alpha: 1)
                onboarding = w
            }
        }
        present(onboarding!, activate: activate)
    }

    private func finishOnboarding() {
        // A new user learns the current app here, so this release's What's New is not shown to them.
        if !settings.onboardingDone { WhatsNewFeed.markSeen() }
        settings.onboardingDone = true
        settings.onboardingPage = 0
        onboarding?.close()
        onboarding?.contentView = nil
        onboarding = nil
        registerHotkeys()
    }

    /// The SwiftUI windows rebuild themselves (LocalizedRoot); AppKit titles and the main menu are set again here.
    private func languageChanged() {
        MainMenu.install(target: self)
        onboarding?.title = String(ui: "Welcome to OpenSkydive")
        settingsWindow?.title = String(ui: "OpenSkydive Settings")
        whatsNewWindow?.title = String(ui: "What's New")
        SupportWindow.shared.languageChanged()
    }

    @objc func showSettings(activate: Bool = true) {
        if settingsWindow == nil {
            let view = SettingsView(supervisor: supervisor, onboarding: { [weak self] in self?.showOnboarding(page: OnboardingView.Page.permissions) })
            settingsWindow = makeWindow(title: String(ui: "OpenSkydive Settings"), view: view, size: NSSize(width: 640, height: 600))
        }
        present(settingsWindow!, activate: activate)
    }

    /// The updates of the bundled feed (WhatsNewView); opening it records the newest release as seen.
    @objc func showWhatsNew(activate: Bool = true) {
        guard let feed = WhatsNewFeed.shared else { return }
        if whatsNewWindow == nil {
            whatsNewWindow = makeWindow(title: String(ui: "What's New"), view: WhatsNewView(feed: feed), size: WhatsNewView.size)
        }
        WhatsNewFeed.markSeen()
        present(whatsNewWindow!, activate: activate)
    }

    private static var background: NSWorkspace.OpenConfiguration {
        let c = NSWorkspace.OpenConfiguration()
        c.activates = false
        return c
    }

    private func makeWindow<V: View>(title: String, view: V, size: NSSize) -> NSWindow {
        let w = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                         styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
                         backing: .buffered, defer: false)
        w.title = title
        w.titlebarAppearsTransparent = true
        w.isReleasedWhenClosed = false
        w.contentView = NSHostingView(rootView: LocalizedRoot { view })
        w.center()
        return w
    }

    /// The plans sheet in a window of its own: the credits strip's "Plans", openskydive://plans, and scripted captures (`--show plans [--pick-plan pro]`).
    func showPlans(activate: Bool = false) {
        let model = AccountModel(base: supervisor.baseURL)
        Task { await model.load() }
        let sheet = AccountPlansSheet(model: model, initialPickPlan: launchOption("--pick-plan"))
        present(makeWindow(title: String(ui: "Choose a plan"), view: sheet, size: NSSize(width: 560, height: 520)), activate: activate)
    }

    /// User-initiated opens activate the app; scripted opens (launch options) only order front.
    private func present(_ w: NSWindow, activate: Bool) {
        if activate {
            NSApp.activate(ignoringOtherApps: true)
            w.makeKeyAndOrderFront(nil)
        } else {
            w.orderFrontRegardless()
        }
    }

    // MARK: Hotkeys

    private func registerHotkeys() {
        hotkeys.unregisterAll()
        var unavailable: Set<String> = []
        if !hotkeys.register(settings.launcherHotkey, action: { [weak self] in self?.hud.toggle() }) {
            unavailable.insert(settings.launcherHotkey.display)
        }
        if !hotkeys.register(settings.stopHotkey, action: { [weak self] in self?.hud.model.stop() }) {
            unavailable.insert(settings.stopHotkey.display)
        }
        if settings.unavailableHotkeys != unavailable { settings.unavailableHotkeys = unavailable }
        hud.watchVoiceKey(VoiceKey(rawValue: settings.voiceKey) ?? .standard)
    }

    // MARK: Status item

    private func installStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = BrandMark.menuBarImage()
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let status = NSMenuItem(title: supervisor.summary, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())
        menu.addItem(item(String(ui: "Open Command Bar  (\(settings.launcherHotkey.display))"), #selector(toggleHUD)))
        menu.addItem(item(String(ui: "Stop  (\(settings.stopHotkey.display))"), #selector(stopRun)))
        menu.addItem(.separator())
        menu.addItem(item(String(ui: "Permissions…"), #selector(openOnboarding)))
        if WhatsNewFeed.shared != nil { menu.addItem(item(String(ui: "What's New"), #selector(openWhatsNew))) }
        menu.addItem(item(String(ui: "Settings…"), #selector(openSettings), key: ","))
        menu.addItem(item(String(ui: "Contact Support…"), #selector(contactSupport)))
        menu.addItem(item(UpdateCheck.shared.menuTitle, #selector(checkForUpdates)))
        menu.addItem(.separator())
        menu.addItem(item(String(ui: "Quit OpenSkydive"), #selector(quit), key: "q"))
    }

    private func item(_ title: String, _ action: Selector, key: String = "") -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.target = self
        return i
    }

    @objc func toggleHUD() { hud.toggle() }
    @objc private func stopRun() { hud.model.stop() }
    @objc func openOnboarding() { showOnboarding(page: OnboardingView.Page.permissions) }
    @objc func openSettings() { showSettings() }
    @objc func contactSupport() { SupportWindow.shared.show() }
    @objc func openWhatsNew() { showWhatsNew() }
    @objc func checkForUpdates() { UpdateCheck.shared.menuAction() }
    @objc private func quit() { NSApp.terminate(nil) }

    // MARK: Launch options

    /// `--then "20:刚才说什么|50:来不及看"`: instructions a scripted check sends later, with their delays in seconds; "30:" only opens the bar.
    private static func later(_ spec: String?) -> [(TimeInterval, String)] {
        (spec ?? "").split(separator: "|").compactMap { item in
            let parts = item.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2, let s = TimeInterval(parts[0]) else { return nil }
            return (s, String(parts[1]))
        }
    }

    private func launchOption(_ name: String) -> String? {
        guard let i = arguments.firstIndex(of: name), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }

    /// Writes the window numbers of the visible app windows (status items and hidden system windows excluded) so a script can capture them by id.
    /// `--snapshot-delay <seconds>` (default 2) waits longer, for a scripted run that takes a while to end.
    private func writeWindowList(surface: String) {
        guard let path = launchOption("--window-list") else { return }
        let delay = launchOption("--snapshot-delay").flatMap(Double.init) ?? 2.0
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            let windows = NSApp.windows.filter { $0.isVisible && !(String(describing: type(of: $0)).contains("StatusBar")) }
            let lines = windows.map { w in
                "\(surface) \(w.windowNumber) \(type(of: w)) \(Int(w.frame.width))x\(Int(w.frame.height)) key=\(w.isKeyWindow)"
            }
            try? (lines.joined(separator: "\n") + "\n").write(toFile: path, atomically: true, encoding: .utf8)
            if let dir = self.launchOption("--snapshot-dir") { WindowSnapshot.write(windows, surface: surface, to: dir) }
        }
    }
}
