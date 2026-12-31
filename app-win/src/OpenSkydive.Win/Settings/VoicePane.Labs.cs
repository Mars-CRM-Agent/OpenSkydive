using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Voice &gt; Labs: the voice-direct switch (src/agent/voice-direct.js, LiveAudio.cs). Shown only to testers
/// who turned labs on in config.json ("labs": true) and only outside mainland China: voice-direct here runs on the
/// account's Mars-Live, and the mainland route is not offered. Off by default; on writes agent.voiceDirect
/// {enabled: true, region: "global"}, which the app and the service read again on the next voice take.
/// </summary>
internal sealed partial class VoicePane
{
    static string ConfigPath()
    {
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_CONFIG"); // the same file as ConfigStore and the service
        return !string.IsNullOrWhiteSpace(env) ? env : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "OpenSkydive", "config.json");
    }

    static JsonObject? ReadConfig()
    {
        try { var p = ConfigPath(); return File.Exists(p) ? JsonNode.Parse(File.ReadAllText(p).TrimStart('\uFEFF')) as JsonObject : new JsonObject(); }
        catch { return null; } // unreadable: never overwrite it
    }

    /// <summary>Mainland China by the system time zone, as the service's region "auto" decides;
    /// OPENSKYDIVE_VOICE_DIRECT_REGION (cn or global) overrides it there and here.</summary>
    internal static bool InMainland() => Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_DIRECT_REGION") switch
    {
        "global" => false,
        "cn" => true,
        _ => TimeZoneInfo.Local.Id is "China Standard Time" or "Asia/Shanghai" or "Asia/Urumqi",
    };

    internal static bool LabsOn(JsonObject? cfg) => cfg?["labs"] is JsonValue v && v.TryGetValue<bool>(out var on) && on;

    UIElement? BuildLabsSection()
    {
        var cfg = ReadConfig();
        if (!LabsOn(cfg) || InMainland()) return null;
        var section = new StackPanel { Spacing = 4 };
        section.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Labs_Section")));
        var direct = WindowChrome.MakeMacSwitch(OpenSkydive.CommandBar.LiveAudio.Enabled(), on =>
        {
            var c = ReadConfig();
            if (c is null) return;
            var agent = c["agent"] as JsonObject ?? new JsonObject();
            if (on) agent["voiceDirect"] = new JsonObject { ["enabled"] = true, ["region"] = "global" };
            else agent.Remove("voiceDirect");
            c["agent"] = agent;
            try
            {
                var p = ConfigPath(); var tmp = p + ".tmp";
                Directory.CreateDirectory(Path.GetDirectoryName(p)!);
                File.WriteAllText(tmp, c.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                File.Move(tmp, p, overwrite: true);
            }
            catch { }
        });
        section.Children.Add(WindowChrome.MakeGroupedCard([WindowChrome.MakeLabeledRow(Loc.T("Labs_VoiceDirect"), direct)]));
        section.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Labs_VoiceDirectDetail")));
        // `--settings-section labs` brings this section into view once the pane has laid out (scripted screenshots).
        var args = Environment.GetCommandLineArgs();
        var at = Array.FindIndex(args, a => a.Equals("--settings-section", StringComparison.OrdinalIgnoreCase));
        if (at >= 0 && at + 1 < args.Length && args[at + 1] == "labs")
            section.Loaded += (_, _) =>
            {
                var timer = section.DispatcherQueue.CreateTimer();
                timer.Interval = TimeSpan.FromSeconds(3);
                timer.IsRepeating = false;
                timer.Tick += (_, _) => section.StartBringIntoView(new BringIntoViewOptions { VerticalAlignmentRatio = 1, AnimationDesired = false });
                timer.Start();
            };
        return section;
    }
}
