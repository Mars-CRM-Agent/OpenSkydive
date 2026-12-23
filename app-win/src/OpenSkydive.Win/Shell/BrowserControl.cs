using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Browser control, one switch per browser (issue #65; the service side is src/executor/browsers.js; macOS
/// BrowserControl.swift). Founder 2026-12-22: browsers are on by default; the user turns one off in Settings ›
/// Browsers. Only this app writes the list of browsers turned off: config.json "browserControlOff".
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
    const string Key = "browserControlOff";

    /// <summary>Raised after a browser was turned on or off here: the command bar drops its offer once that browser is on.</summary>
    public static event Action<string, bool>? Changed;
    static (string Id, DateTime At)? confirmRequest;

    /// <summary>The command bar's "Turn On …" offer: Settings › Browsers opens and asks at once to turn <paramref name="id"/> on,
    /// as one press on the macOS card asks to confirm.</summary>
    public static void RequestConfirm(string id) => confirmRequest = (id, DateTime.UtcNow);

    /// <summary>The browser to ask about, once: taken by the page on screen when its list is in. A request older than a minute
    /// (the service never answered) is dropped, so a later visit to the page never asks out of the blue.</summary>
    public static string? TakeConfirmRequest()
    {
        var r = confirmRequest;
        confirmRequest = null;
        return r is { } q && DateTime.UtcNow - q.At < TimeSpan.FromMinutes(1) ? q.Id : null;
    }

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

    /// <summary>The ids turned off (an unreadable file: every browser, as the service reads it).</summary>
    static HashSet<string> Off()
    {
        var root = ReadRoot();
        var set = new HashSet<string>(StringComparer.Ordinal);
        if (root is null) { set.UnionWith(Names.Keys); return set; }
        if (root[Key] is JsonArray arr)
            foreach (var n in arr) if (n is JsonValue v && v.TryGetValue<string>(out var s)) set.Add(s);
        return set;
    }

    /// <summary>The ids that are on: every browser but those turned off.</summary>
    public static HashSet<string> Enabled() { var on = new HashSet<string>(Names.Keys, StringComparer.Ordinal); on.ExceptWith(Off()); return on; }

    /// <summary>Turns <paramref name="id"/> on or off, keeping every other key. False when the file could not be written.</summary>
    public static bool Set(string id, bool on)
    {
        var root = ReadRoot();
        if (root is null) return false;
        var ids = Off();
        ids.Remove(id);
        if (!on) ids.Add(id);
        if (ids.Count == 0) root.Remove(Key);
        else { var arr = new JsonArray(); foreach (var s in ids.Order(StringComparer.Ordinal)) arr.Add(s); root[Key] = arr; }
        try
        {
            var dir = Path.GetDirectoryName(ConfigPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var tmp = ConfigPath + ".browsers.tmp";
            File.WriteAllText(tmp, root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            File.Move(tmp, ConfigPath, overwrite: true);
            Changed?.Invoke(id, on);
            return true;
        }
        catch { return false; }
    }

    /// <summary>Connected agents (MCP clients) may act in browsers: config.json "mcpBrowserControl" (src/executor/mcp-browser.js).</summary>
    public static bool McpAllowed() => ReadRoot()?["mcpBrowserControl"] is JsonValue v && v.TryGetValue<bool>(out var b) && b;

    /// <summary>Sets or clears the connected-agents grant, keeping every other key.</summary>
    public static bool SetMcp(bool on)
    {
        var root = ReadRoot();
        if (root is null) return false;
        if (on) root["mcpBrowserControl"] = true; else root.Remove("mcpBrowserControl");
        try
        {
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
        // The command bar's windows float above everything; they step back while the dialog is open so they never cover it.
        OpenSkydive.CommandBar.HudWin32.StepBack(true);
        try { if (await dialog.ShowAsync() != ContentDialogResult.Primary) return false; }
        finally { OpenSkydive.CommandBar.HudWin32.StepBack(false); }
        return Set(id, true);
    }
}
