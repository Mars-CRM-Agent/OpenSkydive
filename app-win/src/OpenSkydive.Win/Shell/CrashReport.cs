using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// The crash report of an unhandled exception (CrashLog's XAML and AppDomain handlers): one allowlisted JSON file in
/// %LOCALAPPDATA%\OpenSkydive\crash-reports\pending, which the service sends on its next start
/// (src/telemetry/crashes.js). Written only while the service's "enabled" marker exists (signed in, usage log on),
/// and once per process: XAML and the AppDomain both report the same crash. It carries the exception's type name
/// and the managed frames' method, module and source line; never the message, crash.log or anything else.
/// An error XAML raises in native code has no managed frame and is not reported.
/// </summary>
public static class CrashReport
{
    static int written;

    public static string Dir => Path.Combine(AppPrefs.StateDir, "crash-reports");

#if DEBUG
    const string Channel = "testing";
#else
    const string Channel = "release";
#endif

    public static void Capture(Exception? ex)
    {
        try
        {
            if (ex is null || !File.Exists(Path.Combine(Dir, "enabled"))) return;
            var frames = Frames(ex);
            if (frames.Count == 0 || Interlocked.Exchange(ref written, 1) == 1) return;
            var id = Guid.NewGuid().ToString();
            var report = new JsonObject
            {
                ["platform"] = "windows",
                ["channel"] = Channel,
                ["app_version"] = UpdateCheck.Current,
                ["build"] = Build,
                ["os_version"] = Environment.OSVersion.Version.ToString(),
                ["report"] = new JsonObject
                {
                    ["id"] = id,
                    ["occurred_at"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
                    ["kind"] = "exception",
                    ["type"] = ex.GetType().FullName ?? ex.GetType().Name,
                    ["frames"] = frames,
                },
            };
            var arch = RuntimeInformation.ProcessArchitecture switch
            {
                Architecture.X64 => "x86_64", Architecture.Arm64 => "arm64", Architecture.X86 => "x86", Architecture.Arm => "arm", _ => null,
            };
            if (arch is not null) report["arch"] = arch;
            var pending = Path.Combine(Dir, "pending");
            Directory.CreateDirectory(pending);
            var tmp = Path.Combine(pending, id + ".tmp");
            File.WriteAllText(tmp, report.ToJsonString());
            File.Move(tmp, Path.Combine(pending, id + ".json"));
        }
        catch { } // a crash report must never stop the crash log or the exit
    }

    /// <summary>The build: the commit the exe was built from (its informational version after "+"), else the version.</summary>
    static string Build
    {
        get
        {
            var info = (Assembly.GetEntryAssembly() ?? typeof(CrashReport).Assembly)
                .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "";
            var plus = info.IndexOf('+');
            var rev = plus >= 0 ? info[(plus + 1)..] : "";
            return rev.Length >= 7 ? rev[..Math.Min(12, rev.Length)] : UpdateCheck.Current;
        }
    }

    /// <summary>The throwing thread's managed frames, top first (at most 32).</summary>
    static JsonArray Frames(Exception ex)
    {
        var list = new JsonArray();
        foreach (var f in new StackTrace(ex, true).GetFrames())
        {
            if (list.Count >= 32) break;
            var m = f.GetMethod();
            if (m is null) continue;
            var module = m.Module;
            var frame = new JsonObject
            {
                ["own"] = module.Assembly.GetName().Name?.StartsWith("OpenSkydive", StringComparison.Ordinal) == true,
                ["module"] = module.Name,
                ["image_id"] = module.ModuleVersionId.ToString(),
                ["symbol"] = $"{m.DeclaringType?.FullName}.{m.Name}".TrimStart('.'),
            };
            var file = f.GetFileName();
            if (!string.IsNullOrEmpty(file))
            {
                frame["file"] = Path.GetFileName(file);
                if (f.GetFileLineNumber() > 0) frame["line"] = f.GetFileLineNumber();
            }
            list.Add(frame);
        }
        return list;
    }
}
