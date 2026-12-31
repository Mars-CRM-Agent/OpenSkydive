using System.Diagnostics;
using System.Globalization;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Account, as the macOS AccountSettings.swift (docs/account.md): sign-in happens on the website in the
/// default browser; the pane waits for the service to report it, then shows the plan, the hosted-model switch and
/// troubleshooting. Signed out, nothing else changes. The Skills and Memory rows of the Mac pane have no Windows pane
/// yet (docs/windows-parity/gaps.md).
/// </summary>
internal sealed partial class AccountPane
{
    readonly StackPanel host = new() { Spacing = 4 };
    AccountStatus status = AccountStatus.SignedOut;
    string? error;
    bool waiting;
    bool watchingPayment;
    bool copied;

    public static UIElement Build()
    {
        var pane = new AccountPane();
        pane.Render();
        _ = pane.Load();
        return pane.host;
    }

    /// <summary>`--show plans` (scripted captures): the next Account pane opens the plans sheet once it has loaded.</summary>
    internal static bool OpenPlansOnLoad;

    async Task Load()
    {
        try { status = await AccountClient.Status(); error = null; }
        catch (Exception e) { error = e.Message; }
        Render();
        if (status.SignedIn)
        {
            try { status = await AccountClient.Refresh(); } catch { }
            Render();
        }
        if (OpenPlansOnLoad)
        {
            OpenPlansOnLoad = false;
            if (host.XamlRoot is { } root) _ = AccountDialogs.ShowPlans(this, root);
            else host.Loaded += (_, _) => _ = AccountDialogs.ShowPlans(this, host.XamlRoot);
        }
        if (status.PendingPlan is not null) await WatchPayment();
    }

    internal Task KeepTrial() => status.UseHosted ? Task.CompletedTask : Run(() => AccountClient.UseHosted(true));

    async Task SignIn()
    {
        // Signed out may only mean the first read came while the service was starting (SignInGate).
        if (await SignInGate.SignedIn(AccountClient.Status, s => s.SignedIn) is { } already)
        {
            Apply(already);
            try { status = await AccountClient.Refresh(); } catch { }
            Render();
            return;
        }
        try
        {
            Open(await AccountClient.LoginUrl());
            waiting = true;
            Render();
            // The browser returns to the service; poll until it reports the account (10 minutes at most).
            for (var i = 0; i < 300 && waiting; i++)
            {
                await Task.Delay(2000);
                AccountStatus s;
                try { s = await AccountClient.Status(); } catch { continue; }
                if (!s.SignedIn) continue;
                status = s;
                error = null;
                MarsVoice.Refresh(); // Mars Voice and the hosted planner apply at once, not on the next minute's poll
                break;
            }
        }
        catch (Exception e) { error = e.Message; }
        waiting = false;
        Render();
    }

    /// <summary>After a checkout: follow the status every 2 s while an order is pending (65 minutes at most).</summary>
    internal async Task WatchPayment()
    {
        if (watchingPayment) return;
        watchingPayment = true;
        try
        {
            for (var i = 0; i < 1950; i++)
            {
                try { status = await AccountClient.Status(); } catch { break; }
                Render();
                if (status.PendingPlan is null) break;
                await Task.Delay(2000);
            }
        }
        finally { watchingPayment = false; MarsVoice.Refresh(); }
    }

    async Task Run(Func<Task<AccountStatus>> op)
    {
        try { status = await op(); error = null; }
        catch (Exception e) { error = e.Message; }
        MarsVoice.Refresh();
        Render();
    }

    internal static void Open(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
    }

    void Render()
    {
        host.Children.Clear();
        if (status.SignedIn) SignedIn(); else SignedOut();
        if (error is not null)
        {
            host.Children.Add(WindowChrome.MakeGroupedCard([new TextBlock
            {
                Text = error, FontSize = 11, TextWrapping = TextWrapping.Wrap,
                Foreground = new SolidColorBrush(WindowChrome.Hex(0xFF9F0A))
            }]));
        }
    }

    void SignedOut()
    {
        var buttons = new Grid();
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var left = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        left.Children.Add(WindowChrome.MakeMacButton(Loc.T(waiting ? "Account_Waiting" : "Account_SignInTrial"), () => _ = SignIn(), !waiting));
        if (waiting) left.Children.Add(WindowChrome.MakeMacButton(Loc.T("Voice_Cancel"), () => { waiting = false; Render(); }));
        buttons.Children.Add(left);
        var plans = WindowChrome.MakeMacButton(Loc.T("Account_SeePlans"), () => { PurchaseFunnel.PlansOpened("settings"); _ = AccountDialogs.ShowPlans(this, host.XamlRoot); });
        Grid.SetColumn(plans, 2);
        buttons.Children.Add(plans);
        host.Children.Add(WindowChrome.MakeGroupedCard([
            new TextBlock { Text = Loc.T("Account_Intro"), FontSize = 13, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) },
            new TextBlock { Text = "🎁 " + Loc.T("Account_TrialGift"), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(WindowChrome.Hex(0x0A84FF)) },
            buttons
        ]));
        host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Account_TokenNote")));
    }

    void SignedIn()
    {
        host.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Account_Section")));
        var rows = new List<UIElement>
        {
            WindowChrome.MakeLabeledRow(Loc.T("Account_SignedInAs"), Value(status.Email ?? "—")),
            WindowChrome.MakeLabeledRow(Loc.T("Account_Plan"), Value(PlanLabel()))
        };
        if (status.PendingPlan is not null)
            rows.Add(Note(Loc.Format("Account_PaymentWaiting", PlanName(status.PendingPlan)), WindowChrome.TextSecondary));
        else if (status.PaidPlan is not null)
            rows.Add(Note("✓ " + Loc.Format("Account_PaymentReceived", PlanName(status.PaidPlan)), WindowChrome.Hex(0x30D158)));
        if (status.CreditsUsed is { } used && status.CreditsLimit is { } limit && limit > 0)
        {
            rows.Add(WindowChrome.MakeLabeledRow(Loc.T("Account_Usage"), UsageBar(Math.Min(used / limit, 1))));
            rows.Add(WindowChrome.MakeLabeledRow(Loc.T("Account_CreditsLeft"), Value(Loc.Format("Account_CreditsOf", AccountDialogs.Credits(Math.Max(limit - used, 0)), AccountDialogs.Credits(limit)))));
        }
        var actions = new Grid();
        actions.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        actions.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        actions.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var left = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var trial = status.Plan is null or "trial";
        left.Children.Add(WindowChrome.MakeMacButton(Loc.T(trial ? "Account_ChoosePlan" : "Account_ChangePlan"), () => { PurchaseFunnel.PlansOpened("settings"); _ = AccountDialogs.ShowPlans(this, host.XamlRoot); }));
        left.Children.Add(WindowChrome.MakeMacButton(Loc.T("Account_Refresh"), () => _ = Run(AccountClient.Refresh)));
        actions.Children.Add(left);
        var signOut = WindowChrome.MakeMacButton(Loc.T("Account_SignOut"), () => _ = Run(AccountClient.Logout));
        ((TextBlock)signOut.Content).Foreground = new SolidColorBrush(WindowChrome.Hex(0xFF453A));
        Grid.SetColumn(signOut, 2);
        actions.Children.Add(signOut);
        rows.Add(actions);
        host.Children.Add(WindowChrome.MakeGroupedCard(rows));

        if (status.HostedModel is not null)
        {
            host.Children.Add(new Border { Height = 14 });
            host.Children.Add(WindowChrome.MakeGroupedCard([WindowChrome.MakeLabeledRow(Loc.T("Account_UseHosted"),
                WindowChrome.MakeMacSwitch(status.UseHosted, on => _ = Run(() => AccountClient.UseHosted(on))))]));
            host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Account_UseHostedNote")));
        }
        Troubleshooting();
        DeleteSection();
    }

    /// <summary>Delete the OpenSkydive data or the whole account (AccountDeleteDialog.cs).</summary>
    void DeleteSection()
    {
        host.Children.Add(new Border { Height = 14 });
        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(Note(Loc.T("Account_DeleteRow"), WindowChrome.TextSecondary));
        var button = WindowChrome.MakeMacButton(Loc.T("Account_DeleteButton"), () => _ = AccountDeleteDialog.Show(this, host.XamlRoot));
        ((TextBlock)button.Content).Foreground = new SolidColorBrush(WindowChrome.Hex(0xFF453A));
        Grid.SetColumn(button, 1);
        row.Children.Add(button);
        host.Children.Add(WindowChrome.MakeGroupedCard([row]));
    }

    void Troubleshooting()
    {
        var header = WindowChrome.MakeSectionLabel(Loc.T("Account_Troubleshooting"));
        header.Margin = new Thickness(14, 14, 0, 4);
        host.Children.Add(header);
        var rows = new List<UIElement>();
        if (status.UserId is { } id)
        {
            var idRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            idRow.Children.Add(new TextBlock
            {
                Text = id, FontFamily = new FontFamily("Consolas"), FontSize = 12, MaxWidth = 220, IsTextSelectionEnabled = true,
                TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center,
                Foreground = new SolidColorBrush(WindowChrome.TextSecondary)
            });
            idRow.Children.Add(WindowChrome.MakeMacButton(Loc.T(copied ? "Account_Copied" : "Account_Copy"), () => _ = Copy(id)));
            rows.Add(WindowChrome.MakeLabeledRow(Loc.T("Account_UserId"), idRow));
        }
        rows.Add(WindowChrome.MakeLabeledRow(Loc.T("Account_UsageLog"),
            WindowChrome.MakeMacSwitch(status.UsageLog, on => _ = Run(() => AccountClient.UsageLog(on)))));
        var send = WindowChrome.MakeMacButton(Loc.T("Account_SendLogsEllipsis"), () => _ = AccountDialogs.ShowLogs(host.XamlRoot));
        send.HorizontalAlignment = HorizontalAlignment.Left;
        rows.Add(send);
        host.Children.Add(WindowChrome.MakeGroupedCard(rows));
        host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Account_TroubleshootingNote")));
    }

    async Task Copy(string id)
    {
        var data = new Windows.ApplicationModel.DataTransfer.DataPackage();
        data.SetText(id);
        Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(data);
        copied = true;
        Render();
        await Task.Delay(2000);
        copied = false;
        Render();
    }

    /// <summary>A drawn bar: a WinUI ProgressBar made in code inside a settings card crashes the app (stowed
    /// exception in Microsoft.UI.Xaml.dll), as the voice model cards found.</summary>
    static FrameworkElement UsageBar(double fraction)
    {
        var track = new Grid { Width = 160, Height = 6 };
        track.Children.Add(new Border { CornerRadius = new CornerRadius(3), Background = new SolidColorBrush(Windows.UI.Color.FromArgb(40, 255, 255, 255)) });
        track.Children.Add(new Border
        {
            Width = Math.Max(6, 160 * fraction), HorizontalAlignment = HorizontalAlignment.Left, CornerRadius = new CornerRadius(3),
            Background = new SolidColorBrush(WindowChrome.Hex(0x0A84FF))
        });
        return track;
    }

    static TextBlock Value(string text) => new() { Text = text, FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextSecondary) };

    static TextBlock Note(string text, Windows.UI.Color color) =>
        new() { Text = text, FontSize = 12, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(color) };

    internal static string PlanName(string? id) =>
        string.IsNullOrEmpty(id) ? Loc.T("Account_PlanWord") : CultureInfo.InvariantCulture.TextInfo.ToTitleCase(id);

    string PlanLabel()
    {
        if (status.Plan is not { } p) return Loc.T("Account_NoPlan");
        var end = status.PlanEndsAt is { Length: >= 10 } e ? e[..10] : null;
        // The free trial and every plan (docs/account.md) end; a plan is a one-time 30-day purchase and never renews.
        if (p == "trial") return end is null ? Loc.T("Account_FreeTrial") : Loc.Format("Account_FreeTrialEnds", end);
        return end is null ? PlanName(p) : Loc.Format("Account_Ends", PlanName(p), end);
    }

    internal AccountStatus Current => status;
    internal bool WatchingPayment => watchingPayment;
    internal Task SignInFromPlans() => SignIn();
    internal void SetError(string? message) { error = message; Render(); }
    /// <summary>A status from a call made outside the pane (the delete dialog): signed out after a deletion.</summary>
    internal void Apply(AccountStatus s) { status = s; error = null; MarsVoice.Refresh(); Render(); }
}
