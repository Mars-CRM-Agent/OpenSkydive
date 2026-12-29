// Stand-in for the app's `String(ui:)` (AppLanguage.swift): the app's own tables in app/Resources,
// in the language TEST_LANG names ("en", "zh-Hans", "zh-Hant"), English text as the key.
import Foundation

extension String {
    init(ui resource: LocalizedStringResource) {
        let env = ProcessInfo.processInfo.environment
        let lang = env["TEST_LANG"] ?? "en"
        let key = String(localized: resource)
        guard lang != "en", let dir = env["TEST_RESOURCES"],
              let bundle = Bundle(path: "\(dir)/\(lang).lproj") else { self = key; return }
        self = bundle.localizedString(forKey: key, value: key, table: "Localizable")
    }
}
