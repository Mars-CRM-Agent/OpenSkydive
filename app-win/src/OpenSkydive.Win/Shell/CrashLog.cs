using System.Diagnostics;
using System.Runtime.ExceptionServices;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Records why the app ended in %LOCALAPPDATA%\OpenSkydive\crash.log: unhandled exceptions from XAML, the thread
/// pool and unobserved tasks, and every process exit with the last reason the shell noted (a quit from the tray,
/// or none). An exit with no reason and no exception before it is the silent exit to look for.
/// An error that XAML raises in its own native code reaches UnhandledException with no managed stack, so the last
/// first-chance exceptions are kept with the stack they were thrown on (<see cref="RecentThrows"/>) and written
/// beside every unhandled one: the frame that made the failing call is in that list.
/// </summary>
public static class CrashLog
{
    static string reason = "";
    static bool installed;
    const int Keep = 8;
    static readonly Queue<string> recent = new();
    [ThreadStatic] static bool recording;
    [ThreadStatic] static Exception? lastThrown; // this thread's last throw, for the XAML handler's stackless copy

    public static string FilePath => Path.Combine(AppPrefs.StateDir, "crash.log");

    public static void Install(Microsoft.UI.Xaml.Application app)
    {
        if (installed) return;
        installed = true;
        CrashReport.WriteContext();
        AppDomain.CurrentDomain.FirstChanceException += (_, e) => Remember(e);
        // CrashReport: the allowlisted report the service sends (once per process; both handlers see one crash).
        app.UnhandledException += (_, e) => { CrashReport.Capture(CrashReport.WithStack(e.Exception, lastThrown), certain: false); Write($"xaml-unhandled: {e.Message}", e.Exception, RecentThrows()); };
        AppDomain.CurrentDomain.UnhandledException += (_, e) => { CrashReport.Capture(e.ExceptionObject as Exception, certain: true); Write("unhandled", e.ExceptionObject as Exception, RecentThrows()); };
        TaskScheduler.UnobservedTaskException += (_, e) => { Write("unobserved-task", e.Exception); e.SetObserved(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
            Write($"exit code {Environment.ExitCode}{(reason.Length > 0 ? " · " + reason : " · no quit requested")}", null);
        Write($"start pid {Environment.ProcessId}", null);
    }

    /// <summary>Notes why the app is about to end, for the exit line.</summary>
    public static void Note(string why) => reason = why;

    /// <summary>The last first-chance exceptions, newest last, each with the managed stack it was thrown on.</summary>
    public static string RecentThrows()
    {
        lock (recent) return recent.Count == 0 ? "" : "recent first-chance exceptions (newest last):" + Environment.NewLine + string.Join(Environment.NewLine, recent);
    }

    static void Remember(FirstChanceExceptionEventArgs e)
    {
        lastThrown = e.Exception;
        if (recording) return; // an exception thrown while recording must not recurse
        recording = true;
        try
        {
            var ex = e.Exception;
            var entry = $"  {DateTime.Now:HH:mm:ss.fff} [thread {Environment.CurrentManagedThreadId}] {ex.GetType().Name} 0x{ex.HResult:X8}: {ex.Message.Trim()}"
                + Environment.NewLine + new StackTrace(2, false).ToString().TrimEnd();
            lock (recent)
            {
                recent.Enqueue(entry);
                while (recent.Count > Keep) recent.Dequeue();
            }
        }
        catch { }
        finally { recording = false; }
    }

    public static void Write(string what, Exception? ex, string? more = null)
    {
        try
        {
            Directory.CreateDirectory(AppPrefs.StateDir);
            var line = $"{DateTime.Now:O} [{Process.GetCurrentProcess().Id}] {what}";
            if (ex is not null) line += Environment.NewLine + ex;
            if (!string.IsNullOrEmpty(more)) line += Environment.NewLine + more;
            File.AppendAllText(FilePath, line + Environment.NewLine);
        }
        catch { }
    }
}
