using System.Collections.Concurrent;
using System.Diagnostics;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Trace-only timing of a summon (shortcut to a bar you can type in), on when <c>OPENSKYDIVE_SUMMON_TRACE=1</c>: each
/// <see cref="Mark"/> appends "&lt;QueryPerformanceCounter&gt; &lt;event&gt;" to summon-timing.log in the log dir. The
/// counter is the system-wide one, so a test that sends the shortcut can line its own send time up with these marks.
/// Writing happens on a background thread; with the trace off a mark costs one field read.
/// </summary>
static class SummonTiming
{
    public static readonly bool On = Environment.GetEnvironmentVariable("OPENSKYDIVE_SUMMON_TRACE") == "1";
    static readonly BlockingCollection<string> lines = [];
    static Thread? writer;

    public static void Mark(string name)
    {
        if (!On) return;
        lines.Add($"{Stopwatch.GetTimestamp()} {name}");
        if (writer is not null) return;
        lock (lines)
        {
            if (writer is not null) return;
            writer = new Thread(Write) { IsBackground = true, Name = "summon timing" };
            writer.Start();
        }
    }

    static void Write()
    {
        var dir = Environment.GetEnvironmentVariable("OPENSKYDIVE_LOG_DIR") ?? Path.GetTempPath();
        var path = Path.Combine(dir, "summon-timing.log");
        foreach (var line in lines.GetConsumingEnumerable())
            try { File.AppendAllText(path, line + Environment.NewLine); } catch { }
    }
}
