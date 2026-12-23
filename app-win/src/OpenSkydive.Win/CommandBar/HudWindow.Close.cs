namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar is one window for the life of the app: its hwnd also owns the global hotkeys (HotkeyCenter) and
/// every later Show() reuses it. Alt+F4 or Close from the window menu while the bar has the keyboard used to destroy
/// it, so the summon hotkey, the tray icon and the gear stopped bringing it back until the app was restarted. A
/// close the user asks for now hides the bar, as Escape does; only Dispose (app quit) really closes the window.
/// </summary>
public sealed partial class HudWindow
{
    bool disposing;

    void GuardClose() => window.AppWindow.Closing += (_, e) =>
    {
        if (disposing) return;
        e.Cancel = true;
        Hide();
    };
}
