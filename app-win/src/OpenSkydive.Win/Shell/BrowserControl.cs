using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Browser control, one browser at a time (issue #65; the service side is src/executor/browsers.js; macOS
/// BrowserControl.swift). Browsers are off by default; the user turns one on in Settings › Browsers, or from the
/// command bar after a task was refused in it. Only this app writes the list: config.json "browserControl".
/// The service reads it before every input, so a change applies at once. Password managers and terminals have no switch.
/// </summary>
public static class BrowserControl
{
    /// <summary>Display names of the service's browser ids, for the command bar's offer.</summary>
    public static readonly Dictionary<string, string> Names = new(StringComparer.Ordinal)
    {
        ["chrome"] = "Google Chrome", ["edge"] = "Microsoft Edge", ["firefox"] = "Firefox", ["arc"] = "Arc", ["brave"] = "Brave",
        ["opera"] = "Opera", ["vivaldi"] = "Vivaldi", ["chromium"] = "Chromium", ["zen"] = "Zen",
    };
    const string Key = "browserControl";

    static string ConfigPath
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_CONFIG");
            return !string.IsNullOrWhiteSpace(env) ? env
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "OpenSkydive", "config.json");
        }
    }

    /// <summary>The config as an object; null when the file exists but cannot be read (it is then never overwritten).</summary>
    static JsonObject? ReadRoot()
    {
        if (!File.Exists(ConfigPath)) return new JsonObject();
        try { return JsonNode.Parse(File.ReadAllText(ConfigPath)) as JsonObject; } catch { return null; }
    }

    public static HashSet<string> Enabled()
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        if (ReadRoot()?[Key] is JsonArray arr)
            foreach (var n in arr) if (n is JsonValue v && v.TryGetValue<string>(out var s)) set.Add(s);
        return set;
    }

    /// <summary>Turns <paramref name="id"/> on or off, keeping every other key. False when the file could not be written.</summary>
    public static bool Set(string id, bool on)
    {
        var root = ReadRoot();
        if (root is null) return false;
        var ids = Enabled();
        ids.Remove(id);
        if (on) ids.Add(id);
        if (ids.Count == 0) root.Remove(Key);
        else { var arr = new JsonArray(); foreach (var s in ids.Order(StringComparer.Ordinal)) arr.Add(s); root[Key] = arr; }
        try
        {
            var dir = Path.GetDirectoryName(ConfigPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var tmp = ConfigPath + ".browsers.tmp";
            File.WriteAllText(tmp, root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            File.Move(tmp, ConfigPath, overwrite: true);
            return true;
        }
        catch { return false; }
    }

    /// <summary>Asks the user to confirm with what turning it on allows, then turns it on. True when it is on afterwards.</summary>
    public static async Task<bool> ConfirmAndEnable(XamlRoot root, string id, string name)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = root,
            Title = Loc.Format("Browsers_ConfirmTitle", name),
            Content = new TextBlock { Text = Loc.Format("Browsers_Risk", name), TextWrapping = TextWrapping.Wrap, MaxWidth = 420 },
            PrimaryButtonText = Loc.Format("Browsers_TurnOn", name),
            CloseButtonText = Loc.T("Browsers_Cancel"),
            DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return false;
        return Set(id, true);
    }
}
