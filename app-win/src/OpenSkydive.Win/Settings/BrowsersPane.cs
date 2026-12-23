using System.Net.Http;
using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings › Browsers (issue #65), as the macOS BrowserSettings.swift: the browsers installed on this PC, each with its
/// own switch, on by default. The list comes from the service (GET /browsers, src/executor/browsers.js); a switch
/// writes config.json (<see cref="BrowserControl"/>) and applies to the next input at once. Turning one on asks first;
/// opened from the command bar's offer, the page asks about that browser at once.
/// </summary>
internal static class BrowsersPane
{
    sealed record Row(string Id, string Name, bool On);

    public static UIElement Build(ServiceSupervisor supervisor)
    {
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Browsers_Section")));
        var listHost = new StackPanel { Spacing = 8 };
        root.Children.Add(WindowChrome.MakeGroupedCard([listHost]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Browsers_Footer")));
        // Connected agents (MCP clients): one grant for every browser that is on, until the user turns it off.
        var mcp = WindowChrome.MakeMacSwitch(BrowserControl.McpAllowed(), on => BrowserControl.SetMcp(on));
        root.Children.Add(WindowChrome.MakeGroupedCard([WindowChrome.MakeLabeledRow(Loc.T("Browsers_Mcp"), mcp)]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Browsers_McpFooter")));
        listHost.Children.Add(WindowChrome.MakeCaption(Loc.T("Browsers_Looking"), 12));
        List<Row>? rows = null;

        void Render()
        {
            listHost.Children.Clear();
            if (rows is null) { listHost.Children.Add(WindowChrome.MakeCaption(Loc.T("Browsers_ServiceDown"), 12)); return; }
            if (rows.Count == 0) { listHost.Children.Add(WindowChrome.MakeCaption(Loc.T("Browsers_None"), 12)); return; }
            var on = BrowserControl.Enabled();
            foreach (var r in rows)
            {
                var isOn = on.Contains(r.Id);
                var sw = WindowChrome.MakeMacSwitch(isOn, async v =>
                {
                    if (v) await BrowserControl.ConfirmAndEnable(root.XamlRoot, r.Id, r.Name);
                    else BrowserControl.Set(r.Id, false);
                    Render(); // a cancelled confirmation flips the switch back
                });
                listHost.Children.Add(WindowChrome.MakeLabeledRow(r.Name, sw,
                    Loc.Format(isOn ? "Browsers_RowOn" : "Browsers_RowOff", r.Name)));
            }
        }

        _ = Load();
        async Task Load()
        {
            // The page may open while the service is still starting: try again for about 30 s before saying it is down.
            using var http = new HttpClient(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(3) };
            for (var attempt = 0; attempt < 15 && rows is null; attempt++)
            {
                try
                {
                    using var doc = JsonDocument.Parse(await http.GetStringAsync(new Uri(supervisor.BaseUri, "/browsers")));
                    rows = doc.RootElement.GetProperty("browsers").EnumerateArray()
                        .Select(b => new Row(b.GetProperty("id").GetString() ?? "", b.GetProperty("name").GetString() ?? "", b.GetProperty("on").GetBoolean()))
                        .Where(b => b.Id.Length > 0).ToList();
                }
                catch { await Task.Delay(2000); }
            }
            Render();
            // Opened from the command bar's offer: the page asks about that browser once its list is in and it is on screen
            // (the list can arrive before the new Settings window has laid the page out).
            if (root.IsLoaded) _ = AskIfRequested();
            else root.Loaded += (_, _) => _ = AskIfRequested();
        }

        async Task AskIfRequested()
        {
            if (rows is null || root.XamlRoot is null) return;
            if (BrowserControl.TakeConfirmRequest() is { } ask && rows.Find(r => r.Id == ask) is { } row && !BrowserControl.Enabled().Contains(ask))
            {
                await BrowserControl.ConfirmAndEnable(root.XamlRoot, row.Id, row.Name);
                Render();
            }
        }
        return root;
    }
}
