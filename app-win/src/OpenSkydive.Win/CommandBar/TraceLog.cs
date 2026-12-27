using System.Collections.Concurrent;
using System.Diagnostics;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Writes the glass trace (<see cref="LiquidGlass.Trace"/>) on its own thread. Each line used to be appended on the
/// caller's thread, the UI thread for drags. With tracing on, a drag now and then stood still about 100 ms between two
/// trace lines with no other recorded work (ROG runs b20, b21, issue #161); the appends were the only untimed work there.
/// <c>OPENSKYDIVE_GLASS_TRACE_SYNC=1</c> keeps the old synchronous appends, timed as UI-thread work, to compare.
/// A slow append is logged either way, so a run shows how often the file system holds a write.
/// </summary>
static class TraceLog
{
    /// <summary>An append slower than this is logged.</summary>
    const double SlowMs = 20;

    static readonly bool Sync = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_TRACE_SYNC") == "1";
    static readonly BlockingCollection<(string Path, string Line)> queue = new();
    static readonly object start = new();
    static Thread? writer;

    public static void Write(string path, string line)
    {
        if (Sync)
        {
            using (PressTiming.Span("ui: trace write")) Append(path, line);
            return;
        }
        EnsureWriter();
        try { queue.Add((path, line)); } catch (InvalidOperationException) { }
    }

    static void EnsureWriter()
    {
        if (writer is not null) return;
        lock (start)
        {
            if (writer is not null) return;
            writer = new Thread(Drain) { IsBackground = true, Name = "glass trace", Priority = ThreadPriority.BelowNormal };
            writer.Start();
            // Lines still queued when the app quits are written before it goes.
            AppDomain.CurrentDomain.ProcessExit += (_, _) => { queue.CompleteAdding(); writer.Join(500); };
        }
    }

    static void Drain()
    {
        foreach (var (path, line) in queue.GetConsumingEnumerable()) Append(path, line);
    }

    static void Append(string path, string line)
    {
        var from = Stopwatch.GetTimestamp();
        try { File.AppendAllText(path, line); } catch { }
        var ms = (Stopwatch.GetTimestamp() - from) * 1000.0 / Stopwatch.Frequency;
        if (ms <= SlowMs) return;
        var where = Sync ? "on the calling thread" : "on the trace thread";
        try { File.AppendAllText(path, $"{DateTime.Now:HH:mm:ss.fff} trace write took {ms:F1} ms {where}{Environment.NewLine}"); } catch { }
    }
}
