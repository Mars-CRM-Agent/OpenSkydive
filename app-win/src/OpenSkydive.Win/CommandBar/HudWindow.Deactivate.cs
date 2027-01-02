using System.Runtime.InteropServices;
using System.Text;
using Microsoft.UI.Xaml;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar closes when the user clicks away from it with nothing typed. Right after it opens, though, the
/// Windows shell takes the foreground back by itself: a click on the icon inside the hidden-icons flyout (the ^ next
/// to the clock) closes that flyout after the bar has opened, and the shell then activates the taskbar, on a slow
/// machine about a second after the click. Read as a click away, that folded the bar back into the icon just after
/// it flew out, on every click. Within 2 s of a show, a deactivation to the shell's own taskbar or tray windows takes the keyboard back
/// instead of closing the bar; any other window (the user really clicked away) still closes it.
/// </summary>
public sealed partial class HudWindow
{
    /// <summary>How long after a show the shell's own foreground moves are not read as a click away.</summary>
    static readonly TimeSpan ShellGrace = TimeSpan.FromMilliseconds(2000);

    /// <summary>Window classes of the taskbar, the tray and its hidden-icons flyout (Windows 10 and 11).</summary>
    static readonly HashSet<string> ShellTrayClasses = new(StringComparer.Ordinal)
    {
        "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow",
        "TopLevelWindowForOverflowXamlIsland", "XamlExplorerHostIslandWindow",
    };

    DateTime shownAt = DateTime.MinValue;
    int shellReclaims;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(nint hWnd, StringBuilder name, int max);
    [DllImport("user32.dll")] static extern nint GetAncestor(nint hWnd, uint flags);

    [DllImport("user32.dll")] static extern bool IsIconic(nint hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint hwnd);

    // Give back only the foreground that this bar still owns. A user who switched apps
    // or minimized the old window while a run started has already chosen a new target.
    void RestorePreviousForeground()
    {
        var prior = previousForeground;
        previousForeground = 0;
        if (prior != 0 && prior != hwnd && IsWindowVisible(prior) && !IsIconic(prior)
            && HudWin32.GetForegroundWindow() == hwnd)
            HudWin32.SetForegroundWindow(prior);
    }

    void MarkShown() { shownAt = DateTime.UtcNow; shellReclaims = 0; }

    void OnActivated(WindowActivatedEventArgs e)
    {
        if (e.WindowActivationState != WindowActivationState.Deactivated)
        {
            SummonTiming.Mark("activated");
            if (visible && focusPending)
                window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, FocusInputNow);
            return;
        }
        if (!visible || Model.IsBusy || Model.Consent is not null || !string.IsNullOrEmpty(Model.Text)) return;
        // The new foreground window is known only after this event: decide once the activation has settled.
        window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => DecideClickAway());
    }

    /// <summary>Closes the bar when the foreground left it for another window, unless that is the shell settling.</summary>
    void DecideClickAway()
    {
        if (!visible || Model.IsBusy || Model.Consent is not null || !string.IsNullOrEmpty(Model.Text)) return;
        var fg = HudWin32.GetForegroundWindow();
        if (fg == hwnd) return;
        // A press on our own window (the result card) is decided once the button is up (HudWindow.ClickAway.cs).
        if (DeferWhilePressed(fg)) return;
        var cls = RootClass(fg);
        if (IsShellBounce(DateTime.UtcNow - shownAt, cls, shellReclaims))
        {
            shellReclaims++;
            LiquidGlass.Trace($"deactivate: shell bounce to {cls}, keep the bar ({shellReclaims})");
            TakeKeyboard();
            return;
        }
        LiquidGlass.Trace($"deactivate: to {cls}, close");
        Hide();
    }

    /// <summary>
    /// True when a deactivation this soon after a show, to a window of this class, is the shell settling rather
    /// than the user: a taskbar or tray window, inside the grace, at most twice per show.
    /// </summary>
    internal static bool IsShellBounce(TimeSpan sinceShow, string windowClass, int reclaimed) =>
        sinceShow >= TimeSpan.Zero && sinceShow < ShellGrace && reclaimed < 2 && ShellTrayClasses.Contains(windowClass);

    static string RootClass(nint hwnd)
    {
        if (hwnd == 0) return "";
        var root = GetAncestor(hwnd, 2 /* GA_ROOT */);
        var sb = new StringBuilder(256);
        return GetClassName(root != 0 ? root : hwnd, sb, sb.Capacity) > 0 ? sb.ToString() : "";
    }
}
