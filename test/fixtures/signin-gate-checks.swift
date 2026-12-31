// Checks of SignInGate.swift, compiled together with it by test/signin-gate.test.js (macOS only).
import Foundation

struct Status { let signedIn: Bool }
struct Down: Error {}

@main struct Checks {
    static func main() async {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("FAIL \(what)") } }
        let yes = await SignInGate.signedIn({ Status(signedIn: true) }, { $0.signedIn })
        check("signed in: the status is adopted", yes?.signedIn == true)
        let no = await SignInGate.signedIn({ Status(signedIn: false) }, { $0.signedIn })
        check("signed out: the browser sign-in goes ahead", no == nil)
        let down = await SignInGate.signedIn({ () throws -> Status in throw Down() }, { $0.signedIn })
        check("service not answering: the browser sign-in goes ahead", down == nil)
        print(failed == 0 ? "all checks passed" : "\(failed) failed")
        exit(failed == 0 ? 0 : 1)
    }
}
