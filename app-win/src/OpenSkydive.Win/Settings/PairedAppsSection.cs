using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings › Connected Agents › Paired apps (docs/clients/pairing.md), as macOS PairedAppsSection.swift: every app the
/// user allowed in the pairing window, with what it may do and a Remove button that revokes its token at once.
/// </summary>
internal static class PairedAppsSection
{
    /// <summary>Sample rows for scripted captures (<c>--show paired</c>).</summary>
    public static List<PairedBar.PairedApp>? Sample;

    public static IEnumerable<UIElement> Build()
    {
        var listHost = new StackPanel { Spacing = 8 };
        async Task Reload()
        {
            var apps = Sample ?? await PairedBar.ListAsync();
            listHost.Children.Clear();
            if (apps.Count == 0)
            {
                listHost.Children.Add(WindowChrome.MakeCaption(Loc.T("Pair_ListEmpty"), 12));
                return;
            }
            foreach (var app in apps)
            {
                var remove = WindowChrome.MakeMacButton(Loc.T("Pair_Remove"), () => _ = Confirm(listHost, app, Reload));
                listHost.Children.Add(WindowChrome.MakeLabeledRow(app.Name, remove, Loc.Format("Pair_ListDetail", app.Created, ScopeLine(app))));
            }
        }
        _ = Reload();
        var reloadBtn = new Button { Content = Loc.T("Common_Reload") };
        reloadBtn.Click += (_, _) => _ = Reload();
        return [WindowChrome.MakeSectionLabel(Loc.T("Pair_ListTitle")), WindowChrome.MakeGroupedCard([listHost, reloadBtn])];
    }

    static async Task Confirm(FrameworkElement anchor, PairedBar.PairedApp app, Func<Task> reload)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = anchor.XamlRoot, RequestedTheme = ElementTheme.Dark,
            Title = Loc.Format("Pair_RemoveTitle", app.Name), Content = Loc.T("Pair_RemoveBody"),
            PrimaryButtonText = Loc.T("Pair_Remove"), CloseButtonText = Loc.T("Pair_Cancel"), DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        if (Sample == null) await PairedBar.Revoke(app.Id);
        await reload();
    }

    static string ScopeLine(PairedBar.PairedApp app)
    {
        var parts = new List<string>();
        if (app.Scopes.Contains("ui.command_bar")) parts.Add(Loc.T("Pair_ScopeBar"));
        if (app.Scopes.Contains("account.handoff")) parts.Add(Loc.T("Pair_ScopeSignIn"));
        if (app.Scopes.Contains("agent.task")) parts.Add(Loc.T("Pair_ScopeTasks"));
        if (app.Scopes.Contains("mcp")) parts.Add("MCP");
        return string.Join(", ", parts);
    }
}
