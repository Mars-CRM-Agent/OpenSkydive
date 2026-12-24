using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Marks an in-app update whose Setup is still running. "Update &amp; Restart" quits the app at once, and Setup then
/// runs silently for up to a minute before it relaunches the new version. An instance started in that window (the
/// desktop shortcut, the Start menu, start at login) would find the staged installer, show "Update Ready" again and,
/// when clicked, start a second Setup, so it exits instead. The relaunch Setup starts passes --after-update.
/// </summary>
public static class UpdateInProgress
{
    public const string AfterUpdateArg = "--after-update";
    private static readonly TimeSpan MaxAge = TimeSpan.FromMinutes(10);
    private static string MarkerPath => Path.Combine(UpdateInstaller.UpdatesDir, "installing.json");

    public static void Mark(Process? setup, string version)
    {
        if (setup == null) return;
        try
        {
            Directory.CreateDirectory(UpdateInstaller.UpdatesDir);
            var json = new JsonObject
            {
                ["pid"] = setup.Id,
                ["version"] = version,
                ["started_at"] = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
            };
            File.WriteAllText(MarkerPath, json.ToJsonString());
        }
        catch { }
    }

    /// <summary>
    /// True when this launch should give way to a running in-app update. A launch with --after-update (Setup's
    /// relaunch) never does, and clears the marker; a marker whose Setup has exited, or older than MaxAge, is cleared.
    /// </summary>
    public static bool ShouldYield(string[] args, out string? version)
    {
        version = null;
        if (args.Contains(AfterUpdateArg, StringComparer.OrdinalIgnoreCase))
        {
            Clear();
            return false;
        }
        try
        {
            if (!File.Exists(MarkerPath)) return false;
            var node = JsonNode.Parse(File.ReadAllText(MarkerPath));
            var pid = node?["pid"]?.GetValue<int>() ?? 0;
            version = node?["version"]?.GetValue<string>();
            var at = DateTime.TryParse(node?["started_at"]?.GetValue<string>(), CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind, out var t) ? t : DateTime.MinValue;
            if (pid > 0 && DateTime.UtcNow - at.ToUniversalTime() < MaxAge && IsSetup(pid)) return true;
            if (!string.IsNullOrEmpty(version) && UpdateCheck.IsNewer(version, UpdateCheck.Current))
                CrashLog.Note($"previous update to {version} did not complete (still {UpdateCheck.Current}); will retry");
        }
        catch { }
        Clear();
        return false;
    }

    private static void Clear()
    {
        try { File.Delete(MarkerPath); } catch { }
    }

    private static bool IsSetup(int pid)
    {
        try
        {
            using var p = Process.GetProcessById(pid);
            return !p.HasExited && p.ProcessName.StartsWith("OpenSkydive-Setup", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }
}
