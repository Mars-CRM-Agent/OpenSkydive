using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// A finished or failed run's result card goes by itself (issue #41), as macOS <c>OutputExpiry.swift</c>: after
/// <see cref="AppPrefs.MessageSeconds"/> (20 s by default, 2–60 s; a recalled reply stays at least
/// <see cref="ReplyRecall.HoldSeconds"/>) it fades out and the output is dismissed, as its
/// close button does. The pointer over the card pauses the countdown; once it leaves the countdown starts again from
/// the full time. A card that asks the user to act (Sign in, Set up), a queued instruction, an opened transcript and
/// a card clicked into to copy text stay. So does a card offering to turn a browser on (issue #65), as on macOS.
/// </summary>
internal sealed class OutputExpiry
{
    /// <summary>Standard: long enough to notice a card that appeared away from where the user looked, then read two lines.</summary>
    public const int Min = 2, Max = 60, Standard = 20;
    public static int Clamp(int seconds) => Math.Clamp(seconds, Min, Max);

    const double FadeMs = 400;

    readonly HudModel model;
    readonly nint hwnd;
    readonly Window window;
    readonly UIElement content;
    /// <summary>The transparent room around the card inside the window, in physical pixels.</summary>
    readonly Func<int> marginPx;
    readonly DispatcherQueueTimer timer;
    DateTime? since;
    DateTime? fadeStart;
    bool armed;

    public OutputExpiry(HudModel model, Window window, nint hwnd, UIElement content, Func<int> marginPx)
    {
        this.model = model;
        this.window = window;
        this.hwnd = hwnd;
        this.content = content;
        this.marginPx = marginPx;
        timer = window.DispatcherQueue.CreateTimer();
        timer.Interval = TimeSpan.FromMilliseconds(50);
        timer.Tick += (_, _) => Tick();
    }

    /// <summary>The card has just appeared: its countdown starts.</summary>
    public void Arm()
    {
        Disarm();
        armed = true;
        since = DateTime.UtcNow;
        timer.Start();
    }

    /// <summary>The card went (closed, a new run, expired): no countdown, full opacity for the next one.</summary>
    public void Disarm()
    {
        armed = false;
        timer.Stop();
        since = null;
        fadeStart = null;
        content.Opacity = 1;
    }

    /// <summary>The output waits on the user and must not go by itself.</summary>
    bool Held =>
        model.Phase is not (HudPhase.Finished or HudPhase.Failed) // queued waits for the service
        || model.OffersSignIn || model.OffersSetup || model.OffersBrowser is not null || model.VoiceFix != SpeechTrouble.None || model.OutputOpen
        || HudWin32.GetForegroundWindow() == hwnd;

    bool Hovered()
    {
        if (!HudWin32.GetCursorPos(out var p)) return false;
        var pos = window.AppWindow.Position;
        var size = window.AppWindow.Size;
        var m = marginPx();
        return p.X >= pos.X + m && p.X < pos.X + size.Width - m && p.Y >= pos.Y + m && p.Y < pos.Y + size.Height - m;
    }

    void Tick()
    {
        if (!armed) return;
        var now = DateTime.UtcNow;
        if (fadeStart is { } f)
        {
            var t = (now - f).TotalMilliseconds / FadeMs;
            content.Opacity = Math.Max(0, 1 - t);
            if (t < 1) return;
            // The window hides first (OutputFloat.Vanish), then Disarm brings the opacity back for the next card.
            armed = false;
            timer.Stop();
            model.DismissOutput(expired: true);
            return;
        }
        if (Held || Hovered()) { since = null; return; }
        if (since is not { } start) { since = now; return; }
        // Read each tick: a new value from Settings applies to the card already on screen.
        if ((now - start).TotalSeconds >= Math.Max(Clamp(AppPrefs.Shared.MessageSeconds), model.Recall.Hold)) fadeStart = now;
    }
}
