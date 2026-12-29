// Checks for app/Sources/OpenSkydive/ListenDefaults.swift (run by test/listen-on-open-default.test.js): what a
// stored value from before the update means for listening when the bar opens and for the answer to a spoken
// payment question, and that choices made after the update stay.
import Foundation

@main
struct ListenDefaultsChecks {
    static var failed = 0
    static func check(_ ok: Bool, _ what: String) { if !ok { failed += 1; print("FAIL: \(what)") } }

    /// A scratch defaults domain holding `stored`, migrated once like an app start after the update.
    static func start(_ name: String, _ stored: [String: Any]) -> (UserDefaults, String) {
        let domain = "test.openskydive.listen.\(name).\(getpid())"
        let d = UserDefaults(suiteName: domain)!
        d.removePersistentDomain(forName: domain)
        for (k, v) in stored { d.set(v, forKey: k) }
        ListenDefaults.migrate(d, domain: domain)
        return (d, domain)
    }

    static func main() {
        var (d, domain) = start("unset", [:])
        check(!ListenDefaults.listenOnOpen(d), "never set: the bar opens for typing")
        check(ListenDefaults.listenForAnswer(d), "never set: the answer to a spoken payment question is listened for, as before")
        d.removePersistentDomain(forName: domain)

        (d, domain) = start("storedTrue", ["listenOnOpen": true])
        check(!ListenDefaults.listenOnOpen(d), "true stored before the update is the old default: the bar opens for typing")
        check(ListenDefaults.listenForAnswer(d), "true stored before the update: the answer is still listened for")
        d.removePersistentDomain(forName: domain)

        (d, domain) = start("storedFalse", ["listenOnOpen": false])
        check(!ListenDefaults.listenOnOpen(d), "listening turned off before the update: the bar opens for typing")
        check(!ListenDefaults.listenForAnswer(d), "listening turned off before the update: the answer stays unheard, as before")
        d.removePersistentDomain(forName: domain)

        (d, domain) = start("afterUpdate", [:])
        d.set(true, forKey: "listenOnOpen")
        ListenDefaults.migrate(d, domain: domain)
        check(ListenDefaults.listenOnOpen(d), "turned on after the update: kept")
        d.set(false, forKey: "listenOnOpen")
        ListenDefaults.migrate(d, domain: domain)
        check(ListenDefaults.listenForAnswer(d), "the bar's setting turned off after the update leaves the answer listened for")
        d.removePersistentDomain(forName: domain)

        print(failed == 0 ? "all checks passed" : "\(failed) checks failed")
        exit(failed == 0 ? 0 : 1)
    }
}
