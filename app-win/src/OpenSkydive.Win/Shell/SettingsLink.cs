using System.Net.Http;
using System.Text;
using System.Text.Json;
using OpenSkydive.CommandBar;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// The service's links that change the app itself (src/agent/appsettings.js, src/restart.js), as the
/// macOS app's SettingsLink.swift handles them:
///   openskydive://set?language=system|en|zh-Hans|zh-Hant&amp;listenOnOpen|voiceRewrite=true|false&amp;speechLanguage=zh-CN|""&amp;messageSeconds=2…60&amp;resultsAtBar=true|false&amp;pointClickMarks|pointShots=true|false
///     &amp;iconClick=voice|type|""   what a left click on the tray icon opens ("" follows listenOnOpen again)
///   openskydive://set?launcherHotkey=…&amp;stopHotkey=…&amp;voiceKey=…&amp;shortcutAction=reset|undo|current&amp;reqId=…&amp;port=…
///   openskydive://set?barPlace=default|top_left|…|bottom_right, barNudge=up|down|left|right[:1…10], barLocked=true|false (place_bar, BarMove)
///   openskydive://restart?port=18790   restart the service this app hosts on that port (openskydive restart)
/// A new language applies once the app is opened again, as in the Settings window.
/// </summary>
public static class SettingsLink
{
    static readonly HttpClient ReplyHttp = new() { Timeout = TimeSpan.FromSeconds(3) };
    static readonly HashSet<string> ValidVoiceKeys = ["LeftAlt", "LeftCtrl", "RightCtrl", "RightAlt", "Off"];

    /// <summary>Handles set and restart; false for any other route.</summary>
    public static bool TryHandle(string route, Uri uri, ServiceSupervisor supervisor)
    {
        switch (route)
        {
            case "set":
                Apply(uri, AppPrefs.Shared);
                return true;
            case "restart":
                Restart(uri, supervisor);
                return true;
            default:
                return false;
        }
    }

    public static bool Apply(Uri uri, AppPrefs prefs)
    {
        var items = Query(uri.Query).ToList();
        var map = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (k, v) in items) map[k] = v;
        if (map.ContainsKey("shortcutAction") || map.ContainsKey("launcherHotkey") || map.ContainsKey("stopHotkey") || map.ContainsKey("voiceKey"))
        {
            return ApplyShortcuts(map, prefs);
        }
        var changed = false;
        foreach (var (key, value) in items)
        {
            bool? flag = value == "true" ? true : value == "false" ? false : null;
            switch (key)
            {
                case "language":
                    var lang = value switch { "system" => "", "en" => "en-US", "zh-Hans" => "zh-Hans", "zh-Hant" => "zh-Hant", _ => null };
                    if (lang == null) return Reject(uri);
                    prefs.Language = lang;
                    break;
                case "listenOnOpen" when flag is bool on: prefs.ListenOnOpen = on; break;
                case "voiceRewrite" when flag is bool on: prefs.VoiceRewrite = on; break;
                case "speakReplies" when flag is bool on: prefs.SpeakReplies = on; break;
                case "voiceVolume":
                    // down and up are steps of 25 points; never silent ("别说话了" turns voice feedback off)
                    var now = prefs.VoiceVolume * 100;
                    double? n = value == "down" ? now - 25 : value == "up" ? now + 25 : double.TryParse(value, out var p) ? p : null;
                    if (n is not double pct) return Reject(uri);
                    prefs.VoiceVolume = Math.Clamp(pct / 100, 0.1, 1);
                    SpeechOutput.Shared.SetVolume(prefs.VoiceVolume);
                    break;
                case "resultsAtBar" when flag is bool on: prefs.ResultsAtBar = on; break;
                case "barLocked" when flag is bool on: prefs.BarLocked = on; break;
                case "barPlace" or "barNudge":
                    if ((key == "barPlace" ? BarMove.Place(value) : BarMove.Nudge(value)) is not { } move) return Reject(uri);
                    HudPlacement.Move(move);
                    break;
                case "pointClickMarks" when flag is bool on: prefs.PointClickMarks = on; break;
                case "pointShots" when flag is bool on: prefs.PointShots = on; break;
                case "speechLanguage": prefs.SpeechLanguage = value; break;
                case "messageSeconds":
                    if (!int.TryParse(value, out var seconds) || seconds is < 2 or > 60) return Reject(uri);
                    prefs.MessageSeconds = seconds;
                    break;
                case "iconClick" when value is "voice" or "type" or "": prefs.IconClick = value; break;
                default: return Reject(uri);
            }
            changed = true;
        }
        if (!changed) return Reject(uri);
        prefs.Save();
        return true;
    }

    static bool ApplyShortcuts(Dictionary<string, string> map, AppPrefs prefs)
    {
        map.TryGetValue("reqId", out var reqId);
        var port = map.TryGetValue("port", out var pStr) && int.TryParse(pStr, out var pNum) && pNum > 0 ? pNum : prefs.ServicePort;
        map.TryGetValue("shortcutAction", out var action);

        var prev = new { launcher = prefs.LauncherHotkey, stop = prefs.StopHotkey, voiceKey = prefs.VoiceKey };
        if (action == "current")
        {
            PostShortcutReply(port, new { reqId, ok = true, current = prev });
            return true;
        }
        if (action == "reset")
        {
            prefs.RestoreDefaultShortcuts();
            var cur = new { launcher = prefs.LauncherHotkey, stop = prefs.StopHotkey, voiceKey = prefs.VoiceKey };
            PostShortcutReply(port, new { reqId, ok = true, previous = prev, current = cur });
            return true;
        }

        var nextLauncher = map.TryGetValue("launcherHotkey", out var l) ? l : prefs.LauncherHotkey;
        var nextStop = map.TryGetValue("stopHotkey", out var s) ? s : prefs.StopHotkey;
        var nextVoice = map.TryGetValue("voiceKey", out var v) ? v : prefs.VoiceKey;

        if (string.IsNullOrWhiteSpace(nextStop))
            return FailShortcut(port, reqId, "The stop-task shortcut cannot be cleared.", ActiveHotkeys.DefaultStop);
        if (!HotkeyChord.TryParse(nextLauncher, out var lChord))
            return FailShortcut(port, reqId, $"\"{nextLauncher}\" is not a valid Windows shortcut.", ActiveHotkeys.DefaultLauncher);
        if (!HotkeyChord.TryParse(nextStop, out var sChord))
            return FailShortcut(port, reqId, $"\"{nextStop}\" is not a valid Windows shortcut.", ActiveHotkeys.DefaultStop);
        if (string.Equals(lChord.ToString(), sChord.ToString(), StringComparison.OrdinalIgnoreCase))
            return FailShortcut(port, reqId, $"Open command bar and stop task cannot both use {lChord}.", SuggestWin("stop", lChord.ToString()));
        if (!ValidVoiceKeys.Contains(nextVoice))
            return FailShortcut(port, reqId, $"\"{nextVoice}\" is not a valid Windows voice key.", ActiveHotkeys.DefaultVoiceKey);

        if (map.ContainsKey("launcherHotkey") && HudFocus.ImeOwns(lChord.Modifiers, lChord.Vk))
            return FailShortcut(port, reqId, $"{lChord} is owned by an active Windows input method.", SuggestWin("launcher", lChord.ToString(), sChord.ToString()));
        if (map.ContainsKey("stopHotkey") && HudFocus.ImeOwns(sChord.Modifiers, sChord.Vk))
            return FailShortcut(port, reqId, $"{sChord} is owned by an active Windows input method.", SuggestWin("stop", sChord.ToString(), lChord.ToString()));

        var prevChosen = prefs.VoiceKeyUserChosen;
        prefs.LauncherHotkey = lChord.ToString();
        prefs.StopHotkey = sChord.ToString();
        prefs.VoiceKey = nextVoice;
        if (map.ContainsKey("voiceKey")) prefs.VoiceKeyUserChosen = true;
        prefs.Save();

        if (map.ContainsKey("launcherHotkey") && !string.Equals(ActiveHotkeys.Launcher, prefs.LauncherHotkey, StringComparison.OrdinalIgnoreCase))
        {
            Restore(prefs, prev.launcher, prev.stop, prev.voiceKey, prevChosen);
            return FailShortcut(port, reqId, $"{lChord} is already taken by another app on Windows.", SuggestWin("launcher", lChord.ToString(), prev.stop));
        }
        if (map.ContainsKey("stopHotkey") && !string.Equals(ActiveHotkeys.Stop, prefs.StopHotkey, StringComparison.OrdinalIgnoreCase))
        {
            Restore(prefs, prev.launcher, prev.stop, prev.voiceKey, prevChosen);
            return FailShortcut(port, reqId, $"{sChord} is already taken by another app on Windows.", SuggestWin("stop", sChord.ToString(), prev.launcher));
        }

        var current = new { launcher = prefs.LauncherHotkey, stop = prefs.StopHotkey, voiceKey = prefs.VoiceKey };
        PostShortcutReply(port, new { reqId, ok = true, previous = prev, current });
        return true;
    }

    static void Restore(AppPrefs prefs, string launcher, string stop, string voiceKey, bool userChosen)
    {
        prefs.LauncherHotkey = launcher;
        prefs.StopHotkey = stop;
        prefs.VoiceKey = voiceKey;
        prefs.VoiceKeyUserChosen = userChosen;
        prefs.Save();
    }

    static bool FailShortcut(int port, string? reqId, string reason, string suggestion)
    {
        PostShortcutReply(port, new { reqId, ok = false, reason, suggestion });
        return false;
    }

    static string SuggestWin(string kind, params string[] avoid)
    {
        string[] cands = kind == "stop"
            ? [ActiveHotkeys.DefaultStop, "Ctrl+Alt+Shift+Esc", "Ctrl+Alt+X", "Alt+Shift+Esc"]
            : [ActiveHotkeys.DefaultLauncher, "Alt+Shift+Space", "Ctrl+Shift+Space", "Ctrl+Alt+K"];
        return cands.FirstOrDefault(c => !avoid.Any(a => string.Equals(a, c, StringComparison.OrdinalIgnoreCase))) ?? cands[0];
    }

    static void PostShortcutReply(int port, object payload)
    {
        if (port <= 0) return;
        var json = JsonSerializer.Serialize(payload);
        _ = Task.Run(async () =>
        {
            try
            {
                using var content = new StringContent(json, Encoding.UTF8, "application/json");
                await ReplyHttp.PostAsync($"http://127.0.0.1:{port}/agent/shortcut-reply", content);
            }
            catch { }
        });
    }

    private static void Restart(Uri uri, ServiceSupervisor supervisor)
    {
        var q = Query(uri.Query).ToDictionary(p => p.Key, p => p.Value);
        if (q.TryGetValue("port", out var p) && int.TryParse(p, out var port) && port != supervisor.Port) return;
        if (!supervisor.OwnsService)
        {
            Log($"restart: the service on {supervisor.Port} was not started by this app; nothing restarted");
            return;
        }
        // Kill and wait off the UI thread; the supervisor starts the service again at once.
        _ = Task.Run(supervisor.RestartOwnedService);
    }

    private static IEnumerable<KeyValuePair<string, string>> Query(string query)
    {
        foreach (var part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var i = part.IndexOf('=');
            if (i <= 0) continue;
            yield return new(Uri.UnescapeDataString(part[..i]), Uri.UnescapeDataString(part[(i + 1)..].Replace('+', ' ')));
        }
    }

    private static bool Reject(Uri uri)
    {
        Log($"unusable link {uri}");
        return false;
    }

    private static void Log(string line)
    {
        try
        {
            Directory.CreateDirectory(AppPrefs.StateDir);
            File.AppendAllText(Path.Combine(AppPrefs.StateDir, "service-host.log"), $"OpenSkydive: {line}{Environment.NewLine}");
        }
        catch { }
    }
}
