// Before a sign-in opens the browser, ask the service once more. A pane that loaded while the service was still
// starting shows signed out even when the service holds a valid device token; its Sign in button must not open a
// new link the browser would approve and nothing would answer. Same rule as app-win Shell/SignInGate.cs.

enum SignInGate {
    /// The status when the service answers signed in, else nil: a failed read or a signed-out answer leaves the
    /// browser sign-in to go ahead as before.
    static func signedIn<S>(_ read: () async throws -> S, _ isSignedIn: (S) -> Bool) async -> S? {
        guard let s = try? await read(), isSignedIn(s) else { return nil }
        return s
    }
}
