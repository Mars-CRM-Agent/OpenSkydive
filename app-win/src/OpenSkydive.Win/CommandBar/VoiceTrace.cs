using System.Collections.Concurrent;
using System.Diagnostics;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Timing trace of the voice path, written only when <c>OPENSKYDIVE_VOICE_TRACE=1</c> (tests, never users): when each
/// microphone chunk was captured, queued and sent to the service, and every 250 ms the thread pool's backlog and how long
/// the UI thread took to run a queued no-op. It tells which of the two held the audio when a take was cut mid-sentence
/// (Windows test PC, 2026-12-28: no audio reached the service for about 3 s). Lines go to voice-trace.log in the state dir.
/// </summary>
internal static class VoiceTrace
{
    public static readonly bool On = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_TRACE") == "1";
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    static readonly ConcurrentQueue<string> Lines = new();
    static Thread? writer;

    public static long Ms => Clock.ElapsedMilliseconds;

    public static void Write(string what)
    {
        if (!On) return;
        Lines.Enqueue($"{DateTime.UtcNow:HH:mm:ss.fff} {Ms} {what}");
        Start(null);
    }

    /// <summary>Starts the writer and, with a dispatcher, the 250 ms probe of the thread pool and the UI thread.</summary>
    public static void Start(DispatcherQueue? ui)
    {
        if (!On) return;
        lock (Lines)
        {
            if (writer is not null) { if (ui is not null) Probe(ui); return; }
            var path = Path.Combine(AppPrefs.StateDir, "voice-trace.log");
            writer = new Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        if (!Lines.IsEmpty)
                        {
                            using var w = File.AppendText(path);
                            while (Lines.TryDequeue(out var l)) w.WriteLine(l);
                        }
                    }
                    catch { }
                    Thread.Sleep(200);
                }
            }) { IsBackground = true, Name = "voice-trace" };
            writer.Start();
            if (ui is not null) Probe(ui);
        }
    }

    static bool probing;
    /// <summary>When the UI thread last ran a queued probe: a hang that never ends writes no "ui late" line, so the
    /// probe thread reports one that has lasted over a second while it lasts.</summary>
    static long lastUi;
    static void Probe(DispatcherQueue ui)
    {
        if (probing) return;
        probing = true;
        lastUi = Ms;
        new Thread(() =>
        {
            while (true)
            {
                var sent = Ms;
                ui.TryEnqueue(() => { Interlocked.Exchange(ref lastUi, Ms); var late = Ms - sent; if (late > 100) Write($"ui late {late}ms"); });
                var gap = Ms - Interlocked.Read(ref lastUi);
                if (gap > 1000 && gap % 1000 < 250) Write($"ui stalled {gap}ms");
                ThreadPool.GetAvailableThreads(out var free, out _);
                ThreadPool.GetMaxThreads(out var max, out _);
                var pending = ThreadPool.PendingWorkItemCount;
                if (pending > 4) Write($"pool pending {pending} busy {max - free} threads {ThreadPool.ThreadCount}");
                Thread.Sleep(250);
            }
        }) { IsBackground = true, Name = "voice-probe" }.Start();
    }
}
