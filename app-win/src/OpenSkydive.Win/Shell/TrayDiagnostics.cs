// The tray's diagnostics (docs/account.md "Diagnostics from the menu"): "Copy Diagnostic ID" and "Send Diagnostic
// Logs…". Both work without the Settings window and without an account: the service answers them, and while it is
// down the app runs the service's own one-shot command (OfflineLogs.cs). The dialogs are plain system message boxes,
// so they open even when a XAML window cannot. The macOS menu bar does the same (MenuDiagnostics.swift) with the same words.
using System.Runtime.InteropServices;

namespace OpenSkydive.Win.Shell;

public static class TrayDiagnostics
{
    const uint MbOk = 0x0, MbOkCancel = 0x1, MbIconWarning = 0x30, MbIconInformation = 0x40, MbSetForeground = 0x10000, MbTopmost = 0x40000;
    const int IdOk = 1;

    /// <summary>An upload is running: the tray shows it and offers no second one.</summary>
    public static bool Sending { get; private set; }

    /// <summary>Copies the diagnostic ID and says so. Call on the UI thread (the clipboard needs it).</summary>
    public static async Task CopyId()
    {
        try
        {
            var id = await AccountClient.DiagnosticId();
            if (id.Length == 0) throw new AccountException(Loc.T("Account_NoAnswer"));
            Copy(id);
            await Show(Loc.T("Diag_IdCopied"), id + "\n" + Loc.T("Diag_PasteToSupport"), MbOk | MbIconInformation);
        }
        catch (Exception e)
        {
            await Show(Loc.T("Diag_IdFailed"), e.Message, MbOk | MbIconWarning);
        }
    }

    /// <summary>Lists the files, asks, uploads, copies the OSL code. Call on the UI thread.</summary>
    public static async Task SendLogs()
    {
        if (Sending) return;
        List<AccountFile> files;
        try { files = await AccountClient.LogFiles(); }
        catch (Exception e) { await Show(Loc.T("Diag_NotSent"), e.Message, MbOk | MbIconWarning); return; }
        var list = string.Join("\n", files.Select(f => $"{f.Name}  {Size(f.Bytes)}"));
        if (await Show(Loc.T("Diag_ConsentTitle"), Loc.T("Diag_ConsentBody") + "\n\n" + list, MbOkCancel | MbIconInformation) != IdOk) return;
        Sending = true;
        try
        {
            var id = await AccountClient.SendLogs("");
            Copy(id);
            await Show(Loc.T("Diag_Sent"), Loc.Format("Diag_SentBody", id), MbOk | MbIconInformation);
        }
        catch (Exception e)
        {
            await Show(Loc.T("Diag_NotSent"), Refusal((e as AccountException)?.Code) ?? e.Message, MbOk | MbIconWarning);
        }
        finally { Sending = false; }
    }

    /// <summary>A refused upload in the app's own words, by the service's code (cloud.js uploadErrorCode); null keeps its message.</summary>
    public static string? Refusal(string? code) => code switch
    {
        "signed_out" => Loc.T("Diag_SignedOut"),
        "too_many_uploads" => Loc.T("Diag_TooManyUploads"),
        "too_many_installs" => Loc.T("Diag_TooManyInstalls"),
        "payload_too_large" => Loc.T("Diag_TooLarge"),
        "unavailable" => Loc.T("Diag_Unavailable"),
        "unreachable" => Loc.T("Diag_Unreachable"),
        _ => null
    };

    static void Copy(string text)
    {
        var data = new Windows.ApplicationModel.DataTransfer.DataPackage();
        data.SetText(text);
        Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(data);
        try { Windows.ApplicationModel.DataTransfer.Clipboard.Flush(); } catch { } // keep it after the app quits
    }

    // Off the UI thread: a message box runs its own loop, and the tray and command bar keep working meanwhile.
    static Task<int> Show(string title, string text, uint type) =>
        Task.Run(() => MessageBox(0, text, title, type | MbSetForeground | MbTopmost));

    static string Size(long bytes) => bytes switch
    {
        < 1000 => $"{bytes} B",
        < 1_000_000 => $"{bytes / 1000.0:0.#} KB",
        _ => $"{bytes / 1_000_000.0:0.#} MB"
    };

    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "MessageBoxW")]
    static extern int MessageBox(nint hwnd, string text, string caption, uint type);
}
