// When the command bar starts listening by itself, read from the stored settings (Foundation only, so
// test/fixtures/listen-defaults-checks.swift compiles it without the app).
//   listenOnOpen     the bar listens when it opens (Ctrl+Space, the Dock): off unless the user turns it on.
//   listenForAnswer  the bar listens for the answer to a spoken payment question (HUDModel+Consent): on unless
//                    the user had turned listening off. It followed listenOnOpen until listenOnOpen's default
//                    turned off, and keeps that behaviour.
import Foundation

enum ListenDefaults {
    static let openKey = "listenOnOpen", answerKey = "listenForAnswer", markerKey = "listenOnOpenDefaults"

    /// bool(forKey:) also reads a launch argument (`-listenOnOpen YES`), which arrives as a string.
    static func listenOnOpen(_ d: UserDefaults) -> Bool { d.object(forKey: openKey) != nil && d.bool(forKey: openKey) }

    static func listenForAnswer(_ d: UserDefaults) -> Bool { d.object(forKey: answerKey) == nil || d.bool(forKey: answerKey) }

    /// Once, for values stored before the bar opened for typing by default. A stored listenOnOpen true is read as the
    /// old default (scripts that restored that default wrote it), so the bar opens for typing. A stored false means
    /// the user turned listening off: the answer to a payment question stays unheard too, as it was. A choice made
    /// after this stays as it is.
    static func migrate(_ d: UserDefaults, domain: String?) {
        guard d.integer(forKey: markerKey) < 1 else { return }
        let stored = domain.flatMap { d.persistentDomain(forName: $0)?[openKey] } as? Bool
        if stored == false, d.object(forKey: answerKey) == nil { d.set(false, forKey: answerKey) }
        if stored == true { d.removeObject(forKey: openKey) }
        d.set(1, forKey: markerKey)
    }
}
