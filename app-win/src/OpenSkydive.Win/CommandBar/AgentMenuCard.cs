using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using Windows.UI;
using OpenSkydive.Win.Shell;
using OpenSkydive.Win.Settings;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Dark glass dropdown card for the Agent capsule (<c>docs/windows-parity/command-bar.md §3</c>):
/// picks decider mode, attached MCP agent, built-in planner model (cloud, own key or relay, local) and live video on
/// or off via <c>POST /agent/decider</c>, each applied at once (src/agent/decider.js, issue #43). A live video service
/// with no key says "Needs key" and opens Settings › Model on that service instead of switching to it (issue #246):
/// with no key every task would fail.
/// </summary>
public sealed partial class AgentMenuCard : Grid
{
    readonly StackPanel rows;
    internal FrameworkElement Rows => rows;
    readonly Action<Dictionary<string, object?>> onSelect;
    readonly Action onClose;
    readonly Action openSettings;

    public AgentMenuCard(Action<Dictionary<string, object?>> onSelect, Action onClose, Action openSettings)
    {
        this.onSelect = onSelect;
        this.onClose = onClose;
        this.openSettings = openSettings;
        MinWidth = 250;
        CornerRadius = new CornerRadius(18);
        HudGlass.Dress(this, 18, reading: true);
        Padding = new Thickness(6);
        HorizontalAlignment = HorizontalAlignment.Left;
        VerticalAlignment = VerticalAlignment.Top;
        Visibility = Visibility.Collapsed;

        rows = new StackPanel { Spacing = 0 };
        Children.Add(rows);
    }

    string? shown;

    public void Update(DeciderStatus? decider)
    {
        var mode = decider?.Decider ?? "auto";
        var delegating = decider?.Delegating ?? false;
        var provider = decider?.Provider ?? "";
        // The bar refreshes on every /health poll: rebuilding the rows between a press and its release dropped the
        // click (issue #13), so the rows are rebuilt only when what they show changed.
        var liveOn = (decider?.Realtime ?? false) && !delegating;
        var key = string.Join("|", mode, delegating, provider, liveOn, Loc.CurrentLanguage,
            string.Join(",", decider?.Bridges?.Select(b => $"{b.Id}:{b.Label}:{b.Active}") ?? []),
            string.Join(",", decider?.Providers?.Select(p => $"{p.Name}:{p.Model}:{p.Kind}:{p.NeedsKey}:{p.Down}") ?? []));
        if (key == shown && rows.Children.Count > 0) return;
        shown = key;
        rows.Children.Clear();

        rows.Children.Add(MakeHeader(Loc.T("Agent_DeciderMode")));
        rows.Children.Add(MakeRow(Loc.T("Agent_Auto"), mode == "auto", new() { ["decider"] = "auto" }));
        rows.Children.Add(MakeRow(Loc.T("Agent_McpOnly"), mode == "mcp", new() { ["decider"] = "mcp" }));
        rows.Children.Add(MakeRow(Loc.T("Agent_BuiltIn"), mode == "local", new() { ["decider"] = "local" }));

        if (decider?.Bridges is { Count: > 0 } bridges)
        {
            rows.Children.Add(MakeSeparator());
            rows.Children.Add(MakeHeader(Loc.T("Agent_Attached")));
            foreach (var b in bridges)
                rows.Children.Add(MakeRow(b.Label, delegating && b.Active, new() { ["decider"] = "auto", ["bridge_id"] = b.Id }));
        }

        var all = decider?.Providers ?? [];
        var planners = all.Where(p => p.Kind != "streaming").ToList();
        var lives = all.Where(p => p.Kind == "streaming").ToList();
        if (planners.Count > 0)
        {
            rows.Children.Add(MakeSeparator());
            rows.Children.Add(MakeHeader(Loc.T("Agent_BuiltInModel")));
            foreach (var p in planners)
                rows.Children.Add(p.Down == true
                    // A local model that is not running would fail every task at once: say so and open Settings > Model.
                    ? MenuRows.Row($"{p.Model} · {SourceWord(p)}", !delegating && !liveOn && provider == p.Name, () => { onClose(); SettingsPanes.Request(SettingsPaneId.Model); openSettings(); }, Loc.T("Agent_NotRunning"))
                    : MakeRow($"{p.Model} · {SourceWord(p)}", !delegating && !liveOn && provider == p.Name,
                    new() { ["decider"] = "local", ["provider"] = p.Name }));
        }
        if (lives.Count > 0)
        {
            rows.Children.Add(MakeSeparator());
            rows.Children.Add(MakeHeader(Loc.T("Agent_LiveVideo")));
            rows.Children.Add(MakeRow(Loc.T("Key_Off"), !liveOn, new() { ["realtime"] = false }));
            foreach (var p in lives)
                rows.Children.Add(p.NeedsKey is { } service
                    ? MenuRows.Row(p.Label ?? p.Model, liveOn && provider == p.Name, () => { onClose(); RequestLiveVideo(service); openSettings(); }, Loc.T("Agent_NeedsKey"))
                    : MakeRow(p.Label ?? p.Model, liveOn && provider == p.Name, new() { ["realtime"] = true, ["provider"] = p.Name }));
        }
    }

    /// <summary>Where a planner model runs, after its name.</summary>
    static string SourceWord(DeciderStatus.ProviderInfo p) => (p.Source ?? (p.Kind == "hosted" ? "key" : p.Kind)) switch
    {
        "cloud" => Loc.T("Agent_SourceCloud"),
        "local" => Loc.T("Agent_SourceLocal"),
        _ => Loc.T("Agent_SourceKey"),
    };

    /// <summary>Settings › Model opens on the live video service picked without a key (issue #246).</summary>
    static void RequestLiveVideo(string service) { LiveVideo.Requested = service; SettingsPanes.Request(SettingsPaneId.Model); }

    static TextBlock MakeHeader(string title) => MenuRows.Header(title);
    static Border MakeSeparator() => MenuRows.Separator();
    Button MakeRow(string title, bool isChecked, Dictionary<string, object?> body) =>
        MenuRows.Row(title, isChecked, () => { onClose(); onSelect(body); });
}
