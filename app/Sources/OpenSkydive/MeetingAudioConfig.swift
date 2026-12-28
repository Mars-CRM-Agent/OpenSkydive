// Meeting assistant configuration and founder-pending switches (Item 1399).
// Keeps policy choices easy to change via UserDefaults or environment variables
// instead of hardcoding them; never alters privacy/permission copy.
import Foundation

enum MeetingDisclosureMode: String, Codable, CaseIterable {
    case confirmAndBadge = "confirm_and_badge"
    case chatNotice = "chat_notice"
    case none = "none"
}

enum MeetingRawRecordingPolicy: String, Codable, CaseIterable {
    case uploadAndKeep = "upload_and_keep"
    case transcriptOnly = "transcript_only"
    case autoDelete30d = "auto_delete_30d"
}

enum MeetingBillingPool: String, Codable, CaseIterable {
    case openskydive = "openskydive"
    case mars = "mars"
}

enum MeetingTranscriptionEngine: String, Codable, CaseIterable {
    case auto = "auto"
    case apple = "apple"
    case mars = "mars"

    /// Default policy: on-device Apple SpeechAnalyzer on macOS 26+, Mars Voice on macOS 14-25.
    func resolved(macOSMajor: Int = ProcessInfo.processInfo.operatingSystemVersion.majorVersion) -> MeetingTranscriptionEngine {
        switch self {
        case .auto: return macOSMajor >= 26 ? .apple : .mars
        case .apple: return macOSMajor >= 26 ? .apple : .mars
        case .mars: return .mars
        }
    }
}

struct KnownMeetingApp: Sendable, Equatable {
    let bundleId: String
    let name: String

    static let catalog: [KnownMeetingApp] = [
        KnownMeetingApp(bundleId: "com.tencent.meeting", name: "Tencent Meeting"),
        KnownMeetingApp(bundleId: "us.zoom.xos", name: "Zoom"),
        KnownMeetingApp(bundleId: "com.google.Chrome", name: "Google Chrome"),
        KnownMeetingApp(bundleId: "com.apple.FaceTime", name: "FaceTime"),
        KnownMeetingApp(bundleId: "com.tencent.xinWeChat", name: "WeChat"),
    ]
}

struct MeetingConfig: Codable, Sendable, Equatable {
    var enabled: Bool
    var disclosureMode: MeetingDisclosureMode
    var saveRawRecording: MeetingRawRecordingPolicy
    var billingPool: MeetingBillingPool
    var transcriptionEngine: MeetingTranscriptionEngine

    static let defaults = MeetingConfig(
        enabled: false,
        disclosureMode: .confirmAndBadge,
        saveRawRecording: .uploadAndKeep,
        billingPool: .openskydive,
        transcriptionEngine: .auto
    )

    static func current(env: [String: String] = ProcessInfo.processInfo.environment,
                        store: UserDefaults = .standard) -> MeetingConfig {
        let enabled = env["OPENSKYDIVE_MEETINGS"].map { $0 == "1" || $0.lowercased() == "true" }
            ?? store.bool(forKey: "meeting.enabled")
        let disclosure = (env["OPENSKYDIVE_MEETING_DISCLOSURE"] ?? store.string(forKey: "meeting.disclosureMode"))
            .flatMap(MeetingDisclosureMode.init(rawValue:)) ?? defaults.disclosureMode
        let saveRaw = (env["OPENSKYDIVE_MEETING_SAVE_RAW"] ?? store.string(forKey: "meeting.saveRawRecording"))
            .flatMap(MeetingRawRecordingPolicy.init(rawValue:)) ?? defaults.saveRawRecording
        let billing = (env["OPENSKYDIVE_MEETING_BILLING"] ?? store.string(forKey: "meeting.billingPool"))
            .flatMap(MeetingBillingPool.init(rawValue:)) ?? defaults.billingPool
        let engine = (env["OPENSKYDIVE_MEETING_ENGINE"] ?? store.string(forKey: "meeting.transcriptionEngine"))
            .flatMap(MeetingTranscriptionEngine.init(rawValue:)) ?? defaults.transcriptionEngine
        return MeetingConfig(
            enabled: enabled,
            disclosureMode: disclosure,
            saveRawRecording: saveRaw,
            billingPool: billing,
            transcriptionEngine: engine
        )
    }

    /// Optional scripted remote audio file for offline/e2e testing (mirrors OPENSKYDIVE_VOICE_FILE).
    static func scriptedRemoteURL(env: [String: String] = ProcessInfo.processInfo.environment) -> URL? {
        guard let raw = env["OPENSKYDIVE_MEETING_REMOTE_FILE"]?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else { return nil }
        return URL(fileURLWithPath: raw)
    }
}
