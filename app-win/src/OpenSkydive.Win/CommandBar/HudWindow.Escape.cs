using Microsoft.UI.Xaml.Input;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Esc on the bar. The view handles it (HudView PreviewKeyDown) only while an element of its tree holds keyboard
/// focus. During a run while listening some presses did nothing (4 of 20 on the ROG, 2026-12-26) with the bar's window
/// in front each time; lost focus inside it is the suspected cause, which the line below logs. The voice key's hook
/// (VoiceKeyMonitor) sees every Esc first: when the bar is in front and the view has not handled one within 250 ms,
/// it is handled here and the focused element is logged. The hook is off when the voice key is Off.
/// </summary>
public sealed partial class HudWindow
{
    long escHandledAt; // Environment.TickCount64 of the last Esc handled
    Microsoft.UI.Dispatching.DispatcherQueueTimer? escCheck;

    void HandleEscape()
    {
        escHandledAt = Environment.TickCount64;
        if (Model.IsBusy || Model.Consent is not null) Model.Stop(); else Hide();
    }

    void WatchEscape() => voiceKey.EscapePressed += OnHookEscape;

    void OnHookEscape(long seen)
    {
        if (!visible || HudWin32.GetForegroundWindow() != hwnd) return;
        escCheck?.Stop();
        escCheck = window.DispatcherQueue.CreateTimer();
        escCheck.Interval = TimeSpan.FromMilliseconds(250);
        escCheck.IsRepeating = false;
        escCheck.Tick += (_, _) =>
        {
            if (escHandledAt >= seen || !visible) return;
            var focused = view.XamlRoot is { } root ? FocusManager.GetFocusedElement(root) : null;
            CrashLog.Write($"esc: the bar view missed Esc (focused {focused?.GetType().Name ?? "none"}, busy {Model.IsBusy}, listening {Model.IsListening}), handled from the keyboard hook", null);
            HandleEscape();
        };
        escCheck.Start();
    }
}
