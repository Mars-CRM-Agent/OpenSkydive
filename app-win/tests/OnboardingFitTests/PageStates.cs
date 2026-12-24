using System.Reflection;
using Microsoft.UI.Xaml;
using OpenSkydive.Win.Onboarding;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.FitTests;

/// <summary>Every onboarding page with the states that change its height: account answers, voice failures, long results.</summary>
internal sealed record PageState(string Name, int Page, string Edition = "convenient", Action<OnboardingWindow>? Set = null)
{
    private const string LongResult = "Created the note \"Weekly report\" in Notepad and saved it to Documents. It lists the three meetings on your calendar for tomorrow, the two unread messages from the design team and the invoice that is due on Friday.";

    public static readonly PageState[] All =
    [
        new("1-welcome", OnboardingWindow.PageWelcome),
        new("1-welcome-later", OnboardingWindow.PageWelcome, Set: w => At(w, 9.5)),
        new("2-edition", OnboardingWindow.PageEdition),
        new("3-account", OnboardingWindow.PageAccount, Set: w => Account(w, AccountStatus.SignedOut)),
        new("3-account-waiting", OnboardingWindow.PageAccount, Set: w => Account(w, AccountStatus.SignedOut, waiting: true)),
        new("3-account-error", OnboardingWindow.PageAccount, Set: w => Account(w, AccountStatus.SignedOut, error: "The service at 127.0.0.1:18790 did not answer: No connection could be made because the target machine actively refused it.")),
        new("3-account-signedin", OnboardingWindow.PageAccount, Set: w => Account(w, SignedIn("trial", "mars-2.0-flare"))),
        new("3-account-noplan", OnboardingWindow.PageAccount, Set: w => Account(w, SignedIn(null, null))),
        new("3-geek", OnboardingWindow.PageAccount, "geek"),
        new("4-setup", OnboardingWindow.PageSetup),
        new("5-voice", OnboardingWindow.PageVoice),
        new("5-voice-micfailed", OnboardingWindow.PageVoice, Set: w => Voice(w, "Onb_VoiceMicFailed", "The microphone is in use by another app.", "ShowMicFallbacks")),
        new("5-voice-result", OnboardingWindow.PageVoice, Set: w => Voice(w, "Onb_VoiceSuccessTitle", LongResult, null)),
        new("6-shortcuts", OnboardingWindow.PageShortcuts),
        new("6-shortcuts-later", OnboardingWindow.PageShortcuts, Set: w => At(w, 6.6)),
    ];

    private static AccountStatus SignedIn(string? plan, string? model) =>
        new(true, "u", "a.rather.long.address@example-company.com", plan, null, 120, plan is null ? null : 2000, model, true, true, false, null, null);

    private static void Account(OnboardingWindow w, AccountStatus status, bool waiting = false, string? error = null)
    {
        var page = Get(w, "_accountPage")!;
        Put(page, "_loading", false);
        Put(page, "_status", status);
        Put(page, "_waitingBrowser", waiting);
        Put(page, "_error", error);
        Call(page, "RenderState");
    }

    private static void Voice(OnboardingWindow w, string title, string detail, string? then)
    {
        var page = Get(w, "_voicePage")!;
        Call(page, "SetStatus", Loc.T(title), detail, Microsoft.UI.Colors.White);
        if (then is not null) Call(page, then);
    }

    /// <summary>Holds the animation still, so two runs draw the same picture.</summary>
    public static void Freeze(OnboardingWindow w) => ((Microsoft.UI.Xaml.DispatcherTimer)Get(w, "_timer")!).Stop();

    private static void At(OnboardingWindow w, double seconds)
    {
        Put(w, "_demoTime", seconds);
        Call(w, "OnTick", null, null);
    }

    /// <summary>The account page asks the service first; its answer must not overwrite the state under test.</summary>
    public static bool Loading(OnboardingWindow w) => Get(w, "_accountPage") is { } p && (bool)Get(p, "_loading")!;

    private const BindingFlags Any = BindingFlags.Instance | BindingFlags.NonPublic;
    private static object? Get(object o, string f) => o.GetType().GetField(f, Any)!.GetValue(o);
    private static void Put(object o, string f, object? v) => o.GetType().GetField(f, Any)!.SetValue(o, v);
    private static void Call(object o, string m, params object?[] a) => o.GetType().GetMethod(m, Any)!.Invoke(o, a);
}
