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
/// A crash no handler sees (WinUI's fail-fast 0xC000027B for a DispatcherQueue callback, a native fault) is read by
/// the service at the next launch from this app's own Application log events (src/telemetry/win-events.js): this
/// class leaves it the app's context (app.json) and the processes whose crash it already wrote (handled-processes).
/// XAML's UnhandledException does not always end the process (an exception in a window's Closed handler is reported
/// and the app runs on), so its report waits in unconfirmed\&lt;pid&gt;-&lt;start&gt;.json until the service finds that process's
/// Application Error event at the next launch; without one it is deleted, so a process that lived on never reports.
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

    /// <param name="certain">The process is ending (AppDomain.UnhandledException); false for XAML's handler.</param>
    public static void Capture(Exception? ex, bool certain)
    {
        try
        {
            if (ex is null || !File.Exists(Path.Combine(Dir, "enabled"))) return;
            var frames = Frames(ex);
            if (frames.Count == 0 || Interlocked.Exchange(ref written, 1) == 1) return;
            var id = Guid.NewGuid().ToString();
            var report = Envelope();
            report["report"] = new JsonObject
            {
                ["id"] = id,
                ["occurred_at"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
                ["kind"] = "exception",
                ["type"] = ex.GetType().FullName ?? ex.GetType().Name,
                ["frames"] = frames,
            };
            using var self = Process.GetCurrentProcess();
            var process = $"{Environment.ProcessId} {self.StartTime.ToFileTimeUtc()}";
            var folder = Path.Combine(Dir, certain ? "pending" : "unconfirmed");
            var name = certain ? id : process.Replace(' ', '-');
            Directory.CreateDirectory(folder);
            var tmp = Path.Combine(folder, name + ".tmp");
            File.WriteAllText(tmp, report.ToJsonString());
            File.Move(tmp, Path.Combine(folder, name + ".json"), overwrite: true);
            // The same crash also appears as an Application Error event; the service skips this process's event.
            if (certain) File.AppendAllText(Path.Combine(Dir, "handled-processes"), process + "\n");
        }
        catch { } // a crash report must never stop the crash log or the exit
    }

    /// <summary>
    /// XAML hands an exception that crossed a WinRT boundary (an event handler, a DispatcherQueue item) to
    /// UnhandledException rebuilt from the WinRT error: same HRESULT, no stack. The original is the last one thrown on
    /// this thread (CrashLog keeps it from FirstChanceException); only a crash that is already certain reaches here.
    /// </summary>
    public static Exception? WithStack(Exception? reported, Exception? lastThrown)
    {
        if (reported is null || new StackTrace(reported).FrameCount > 0) return reported;
        return lastThrown is not null && lastThrown.HResult == reported.HResult && new StackTrace(lastThrown).FrameCount > 0
            ? lastThrown : reported;
    }

    /// <summary>
    /// Leaves the service this run's context for crashes it reads from the event log at the next launch: the envelope
    /// fields it sends, and this executable's path, which only matches events to this copy and is never sent.
    /// </summary>
    public static void WriteContext()
    {
        try
        {
            Directory.CreateDirectory(Dir);
            var context = Envelope();
            context["exe"] = Environment.ProcessPath;
            var tmp = Path.Combine(Dir, "app.json.tmp");
            File.WriteAllText(tmp, context.ToJsonString());
            File.Move(tmp, Path.Combine(Dir, "app.json"), overwrite: true);
        }
        catch { }
    }

    static JsonObject Envelope()
    {
        var envelope = new JsonObject
        {
            ["platform"] = "windows",
            ["channel"] = Channel,
            ["app_version"] = UpdateCheck.Current,
            ["build"] = Build,
            ["os_version"] = Environment.OSVersion.Version.ToString(),
        };
        var arch = RuntimeInformation.ProcessArchitecture switch
        {
            Architecture.X64 => "x86_64", Architecture.Arm64 => "arm64", Architecture.X86 => "x86", Architecture.Arm => "arm", _ => null,
        };
        if (arch is not null) envelope["arch"] = arch;
        return envelope;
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
