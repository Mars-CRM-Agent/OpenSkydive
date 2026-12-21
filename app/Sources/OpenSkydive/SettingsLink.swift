// openskydive://set: the agents' change_settings tool (src/agent/appsettings.js) changes the app's own
// settings in place, the same values the Settings window holds:
//   language=system|en|zh-Hans|zh-Hant   interface language (system follows macOS)
//   showInDock|listenOnOpen|voiceRewrite=true|false
//   speechLanguage=zh-CN|en-US|…|""      voice input language ("" is automatic)
//   messageSeconds=2…60                   seconds a finished run's result stays on screen
//   resultsAtBar=true|false              results under the bar (true) or where the run acted
//   speakReplies=true|false              voice feedback (the live model's own voice)
//   voiceVolume=down|up|0…100            loudness of that voice (down and up are steps of 25 points)
// A new interface language applies at once, the command bar included (AppLanguage).
import AppKit

@MainActor
enum SettingsLink {
    /// Applies the link to `settings`.
    static func apply(_ url: URL, to settings: AppSettings, model: HUDModel) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        var changed = false
        for item in items {
            guard let value = item.value else { continue }
            let flag = value == "true" ? true : value == "false" ? false : nil
            switch (item.name, flag) {
            case ("language", _):
                guard let language = AppLanguage(rawValue: value == "system" ? "" : value) else { return reject(url) }
                AppLanguage.choose(language)
            case ("showInDock", let on?): settings.showInDock = on
            case ("listenOnOpen", let on?): settings.listenOnOpen = on
            case ("voiceRewrite", let on?): settings.voiceRewrite = on
            case ("speakReplies", let on?): settings.speakReplies = on
            case ("resultsAtBar", let on?): settings.resultsAtBar = on
            case ("speechLanguage", _): settings.speechLanguage = value
            case ("voiceVolume", _):
                let now = settings.voiceVolume * 100
                guard let n = value == "down" ? now - 25 : value == "up" ? now + 25 : Double(value) else { return reject(url) }
                settings.voiceVolume = min(1, max(0.1, n / 100)) // never silent: "别说话了" turns it off
            case ("messageSeconds", _):
                guard let n = Int(value), OutputExpiry.range.contains(n) else { return reject(url) }
                settings.messageSeconds = n
            default: return reject(url)
            }
            changed = true
        }
        if !changed { reject(url) }
    }

    private static func reject(_ url: URL) { NSLog("OpenSkydive: unusable link \(url)") }
}
