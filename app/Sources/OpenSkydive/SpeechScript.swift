// Converts recognized Simplified Chinese speech text to Traditional Chinese when the UI is zh-Hant
// and speech language is automatic or Traditional Chinese, so local models (Qwen3-ASR, X-ASR) and
// cloud engines that emit Simplified characters follow the user's Traditional Chinese script.
import Foundation

enum SpeechScript {
    /// True when recognized Chinese speech should be converted to Traditional Chinese.
    static func prefersTraditional(uiLanguage: String, speechLanguage: String) -> Bool {
        guard uiLanguage == "zh-Hant" else { return false }
        let s = speechLanguage.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if s.isEmpty { return true }
        if s.hasPrefix("zh-hans") || s.hasPrefix("zh-cn") || s.hasPrefix("zh-sg") { return false }
        return s.hasPrefix("zh")
    }

    /// Converts Simplified Chinese characters to Traditional Chinese using ICU Hans-Hant.
    static func toTraditional(_ text: String) -> String {
        guard !text.isEmpty else { return text }
        return text.applyingTransform(StringTransform("Hans-Hant"), reverse: false) ?? text
    }

    @MainActor
    static func normalize(_ text: String) -> String {
        normalize(text, uiLanguage: AppLanguage.running, speechLanguage: AppSettings.shared.speechLanguage)
    }

    static func normalize(_ text: String, uiLanguage: String, speechLanguage: String) -> String {
        guard !text.isEmpty, prefersTraditional(uiLanguage: uiLanguage, speechLanguage: speechLanguage) else { return text }
        return toTraditional(text)
    }
}
