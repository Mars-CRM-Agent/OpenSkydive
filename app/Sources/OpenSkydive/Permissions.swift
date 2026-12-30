// The three macOS approvals OpenSkydive needs, their live status and how to ask for each.
import AppKit
import AVFoundation
import ApplicationServices

enum Permission: String, CaseIterable, Identifiable {
    case screen, accessibility, microphone
    var id: String { rawValue }

    var title: String {
        switch self {
        case .screen: return String(ui: "Screen Recording")
        case .accessibility: return String(ui: "Accessibility")
        case .microphone: return String(ui: "Microphone")
        }
    }

    var detail: String {
        switch self {
        case .screen: return String(ui: "Lets OpenSkydive look at the one window it is working in, even behind other windows.")
        case .accessibility: return String(ui: "Lets it read buttons and fields and click or type in background apps without moving your pointer.")
        case .microphone: return String(ui: "Only while it listens: in voice mode, or for your answer to a question it reads aloud. Depending on the voice model, speech becomes text on this Mac or in the cloud.")
        }
    }

    var symbol: String {
        switch self {
        case .screen: return "rectangle.dashed.badge.record"
        case .accessibility: return "hand.point.up.left.and.text"
        case .microphone: return "mic"
        }
    }

    var settingsURL: URL {
        let anchor: String
        switch self {
        case .screen: anchor = "Privacy_ScreenCapture"
        case .accessibility: anchor = "Privacy_Accessibility"
        case .microphone: anchor = "Privacy_Microphone"
        }
        return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)")!
    }

    var granted: Bool {
        switch self {
        case .screen: return CGPreflightScreenCaptureAccess()
        case .accessibility: return AXIsProcessTrusted()
        case .microphone: return AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        }
    }

    /// Opens the permission's System Settings list and docks the drag helper on it.
    /// Avoids CGRequestScreenCaptureAccess / AXIsProcessTrustedWithOptions(prompt: true): those spawn
    /// macOS alert panels behind System Settings that macOS never auto-dismisses after Quit & Reopen.
    @MainActor
    func request() {
        switch self {
        case .screen:
            if !CGPreflightScreenCaptureAccess() { openSettings(); DragHelper.shared.present(for: self) }
        case .accessibility:
            if !AXIsProcessTrusted() { openSettings(); DragHelper.shared.present(for: self) }
        case .microphone:
            switch AVCaptureDevice.authorizationStatus(for: .audio) {
            case .notDetermined: AVCaptureDevice.requestAccess(for: .audio) { _ in }
            default: openSettings()
            }
        }
    }

    func openSettings() { NSWorkspace.shared.open(settingsURL) }
}

enum Permissions {
    static var allGranted: Bool { Permission.allCases.allSatisfy(\.granted) }
    /// Screen Recording and Accessibility are needed for core work; Microphone is optional until voice is used.
    static var requiredGranted: Bool { Permission.screen.granted && Permission.accessibility.granted }
}

/// Polls the grants once a second so the onboarding cards update as soon as macOS changes them.
@MainActor
final class PermissionStatus: ObservableObject {
    @Published var granted: [Permission: Bool] = [:]
    nonisolated(unsafe) private var timer: Timer?

    init() {
        refresh()
    }

    deinit {
        timer?.invalidate()
    }

    func start() {
        refresh()
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    func refresh() {
        let now = Self.preview ?? Dictionary(uniqueKeysWithValues: Permission.allCases.map { ($0, $0.granted) })
        if (granted[.screen] == false && now[.screen] == true)
            || (granted[.accessibility] == false && now[.accessibility] == true) {
            // A helper started before a grant (or by an older LaunchServices launch) restarts to pick it up.
            ServiceSupervisor.stopNestedHelper()
        }
        if now != granted { granted = now }
    }

    var allGranted: Bool { Permission.allCases.allSatisfy { granted[$0] == true } }
    var requiredGranted: Bool { granted[.screen] == true && granted[.accessibility] == true }

    /// `--preview-granted screen,accessibility,microphone` with `--show onboarding`: those approvals are drawn as granted,
    /// for scripted screenshots of the permissions page. Never read in a normal launch.
    private static let preview: [Permission: Bool]? = {
        let args = CommandLine.arguments
        guard args.contains("--show"), let i = args.firstIndex(of: "--preview-granted"), i + 1 < args.count else { return nil }
        let on = Set(args[i + 1].split(separator: ",").map(String.init))
        return Dictionary(uniqueKeysWithValues: Permission.allCases.map { ($0, on.contains($0.rawValue)) })
    }()
}
