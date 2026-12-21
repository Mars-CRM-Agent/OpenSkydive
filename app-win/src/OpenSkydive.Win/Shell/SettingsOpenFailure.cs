using System.Runtime.InteropServices;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Settings could not be built (issue #108: a config.json the app could not read ended the process on the gear
/// click). The exception goes to crash.log and the user gets a plain message, so the app keeps running.
/// </summary>
public static class SettingsOpenFailure
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(nint hWnd, string text, string caption, uint type);

    public static void Report(Exception ex)
    {
        CrashLog.Write("settings-open failed", ex);
        try
        {
            const uint MB_ICONWARNING = 0x30, MB_SETFOREGROUND = 0x10000;
            MessageBoxW(0, Loc.Format("Settings_OpenFailed", ex.Message), Loc.T("Settings_Title"), MB_ICONWARNING | MB_SETFOREGROUND);
        }
        catch { }
    }
}
