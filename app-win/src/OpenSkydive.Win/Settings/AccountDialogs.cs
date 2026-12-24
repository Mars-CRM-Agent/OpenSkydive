using System.Globalization;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// The Account pane's sheets, as the macOS AccountSheets.swift: the way to the purchase page (PurchaseDialog.cs) and the
/// log-upload consent sheet, which lists every file before anything is sent.
/// </summary>
internal static class AccountDialogs
{
    /// <summary>Prices in yuan for a PC set to mainland China, else in US dollars.</summary>
    internal static string Currency => Environment.GetEnvironmentVariable("OPENSKYDIVE_CURRENCY")?.ToUpperInvariant() is "CNY" or "USD"
        ? Environment.GetEnvironmentVariable("OPENSKYDIVE_CURRENCY")!.ToUpperInvariant()
        : RegionInfo.CurrentRegion.TwoLetterISORegionName == "CN" ? "CNY" : "USD";

    internal static string Price(AccountPlan p) =>
        Currency == "CNY" && p.Cny is { } cny ? "¥" + Trim(cny) : "$" + Trim(p.Usd);

    /// <summary>A credit amount as the user reads it: whole, grouped, rounded down.</summary>
    internal static string Credits(double v) => ((long)Math.Floor(v)).ToString("N0", CultureInfo.InvariantCulture);

    static string Trim(double v) => v == Math.Round(v) ? ((int)v).ToString(CultureInfo.InvariantCulture) : v.ToString("0.0", CultureInfo.InvariantCulture);

    static ContentDialog Dialog(XamlRoot root, string title, UIElement body, double width) => new()
    {
        XamlRoot = root,
        RequestedTheme = ElementTheme.Dark,
        Title = title,
        Content = new ScrollViewer { Content = body, MaxHeight = 460, Width = width },
        CloseButtonText = Loc.T("Account_Close")
    };

    /// <summary>Callers do not wait for the page, so a failure to build it is logged and shown in the pane.</summary>
    public static async Task ShowPlans(AccountPane pane, XamlRoot root)
    {
        try { await PurchaseDialog.Show(pane, root); }
        catch (Exception e) { CrashLog.Write("plans-open failed", e); pane.SetError(e.Message); }
    }

    public static async Task ShowLogs(XamlRoot root)
    {
        var body = new StackPanel { Spacing = 10 };
        body.Children.Add(WindowChrome.MakeCaption(Loc.T("Account_LogsIntro"), 13));
        var list = new StackPanel { Spacing = 4 };
        body.Children.Add(list);
        var note = new TextBox { PlaceholderText = Loc.T("Account_LogsNote"), AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = 60 };
        body.Children.Add(note);
        var result = new TextBlock { FontSize = 13, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) };
        body.Children.Add(result);
        var dialog = Dialog(root, Loc.T("Account_SendLogs"), body, 440);
        dialog.PrimaryButtonText = Loc.T("Account_Send");
        dialog.DefaultButton = ContentDialogButton.Primary;
        List<AccountFile> files;
        try { files = await AccountClient.LogFiles(); }
        catch (Exception e) { files = []; result.Text = e.Message; }
        foreach (var f in files) list.Children.Add(WindowChrome.MakeLabeledRow(f.Name, WindowChrome.MakeCaption(Size(f.Bytes), 12)));
        dialog.IsPrimaryButtonEnabled = files.Count > 0;
        dialog.PrimaryButtonClick += async (d, args) =>
        {
            args.Cancel = true; // stay open to show the ticket
            var deferral = args.GetDeferral();
            d.IsPrimaryButtonEnabled = false;
            d.PrimaryButtonText = Loc.T("Account_Sending");
            try { result.Text = Loc.Format("Account_Sent", await AccountClient.SendLogs(note.Text)); }
            catch (Exception e) { result.Text = e.Message; d.IsPrimaryButtonEnabled = true; }
            d.PrimaryButtonText = Loc.T("Account_Send");
            deferral.Complete();
        };
        await dialog.ShowAsync();
    }

    static string Size(long bytes) => bytes switch
    {
        < 1000 => $"{bytes} B",
        < 1_000_000 => $"{bytes / 1000.0:0.#} KB",
        _ => $"{bytes / 1_000_000.0:0.#} MB"
    };
}
