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
    const uint WM_KEYDOWN = 0x0100;
    const nint VK_ESCAPE = 0x1B;
    const nuint EscSubclassId = 0x4F534553; // 'OSES'

    long escHandledAt; // Environment.TickCount64 of the last Esc handled
    Microsoft.UI.Dispatching.DispatcherQueueTimer? escCheck;
    HudWin32.SubclassProc? escSubclass;

    void HandleEscape()
    {
        escHandledAt = Environment.TickCount64;
        if (view.ContextMenuOpen) { view.CloseContextMenu(); return; }
        if (Model.IsBusy || Model.Consent is not null) Model.Stop(); else Hide();
    }

    void WatchEscape()
    {
        voiceKey.EscapePressed += OnHookEscape;
        // When Win32 focus sits on the top-level hwnd instead of the XAML island (e.g. after TakeForeground/SetFocus
        // or clicking the bar while inputBox is collapsed), WM_KEYDOWN reaches hwnd directly and never enters XAML.
        escSubclass = EscWndProc;
        HudWin32.SetWindowSubclass(hwnd, escSubclass, EscSubclassId, 0);
    }

    void UnwatchEscape()
    {
        if (escSubclass is null) return;
        HudWin32.RemoveWindowSubclass(hwnd, escSubclass, EscSubclassId);
        escSubclass = null;
    }

    nint EscWndProc(nint hWnd, uint uMsg, nint wParam, nint lParam, nuint uIdSubclass, nuint dwRefData)
    {
        if (uMsg == WM_KEYDOWN && wParam == VK_ESCAPE && visible)
        {
            HandleEscape();
            return 0;
        }
        return HudWin32.DefSubclassProc(hWnd, uMsg, wParam, lParam);
    }

    void OnHookEscape(long seen)
    {
        if (!visible || view.ContextMenuOpen || HudWin32.GetForegroundWindow() != hwnd) return;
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
