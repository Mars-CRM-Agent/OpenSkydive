using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

/// <summary>
/// A press on one of OpenSkydive's own windows (the result card) takes the foreground from the bar while the button is
/// still down. Read as a click away at once, the bar closed under the press, and closing it moved a card that was not
/// dragged yet to the bar's place (OutputFloat.BarChanged): the card jumped 40 px and its glass showed the desktop of
/// the old place for a few frames (ROG run b22). The decision now waits for the button to come up, so a drag first pins
/// the card where it is and the bar closes after it, as it did before the desktop capture left the bar's thread, when
/// the same decision ran late by accident.
/// </summary>
public sealed partial class HudWindow
{
    /// <summary>How often the deferred decision checks the button, and how long it waits at most.</summary>
    static readonly TimeSpan PressPoll = TimeSpan.FromMilliseconds(30), PressWaitMax = TimeSpan.FromSeconds(30);

    DispatcherQueueTimer? pressWait;
    DateTime pressWaitFrom;

    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hWnd, out uint pid);

    /// <summary>True (and the decision deferred) when the foreground is our own window and the button is still down.</summary>
    bool DeferWhilePressed(nint fg)
    {
        if (fg == 0 || !GlassDrag.ButtonDown() || !IsOwnWindow(fg)) return false;
        if (pressWait is { IsRunning: true }) return true;
        LiquidGlass.Trace("deactivate: to our own window under a press, decide after the button is up");
        pressWaitFrom = DateTime.UtcNow;
        pressWait ??= NewPressWait();
        pressWait.Start();
        return true;
    }

    DispatcherQueueTimer NewPressWait()
    {
        var t = window.DispatcherQueue.CreateTimer();
        t.Interval = PressPoll;
        t.IsRepeating = true;
        t.Tick += (_, _) =>
        {
            if (visible && GlassDrag.ButtonDown() && DateTime.UtcNow - pressWaitFrom < PressWaitMax) return;
            t.Stop();
            DecideClickAway();
        };
        return t;
    }

    static bool IsOwnWindow(nint hwnd)
    {
        GetWindowThreadProcessId(hwnd, out var pid);
        return pid == (uint)Environment.ProcessId;
    }
}
