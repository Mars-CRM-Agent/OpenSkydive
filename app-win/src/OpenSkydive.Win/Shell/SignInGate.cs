namespace OpenSkydive.Win.Shell;

/// <summary>
/// Before a sign-in opens the browser, ask the service once more. A pane that loaded while the service was still
/// starting shows signed out even when the service holds a valid device token; its Sign in button must not open a new
/// link the browser would approve and nothing would answer. Same rule as the macOS SignInGate.swift.
/// </summary>
internal static class SignInGate
{
    /// <summary>The status when the service answers signed in, else null: a failed read or a signed-out answer leaves
    /// the browser sign-in to go ahead as before.</summary>
    public static async Task<T?> SignedIn<T>(Func<Task<T>> read, Func<T, bool> isSignedIn) where T : class
    {
        try { var s = await read(); return isSignedIn(s) ? s : null; }
        catch { return null; }
    }
}
