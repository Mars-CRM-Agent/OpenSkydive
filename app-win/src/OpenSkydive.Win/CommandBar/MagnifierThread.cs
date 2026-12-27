using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The thread that owns the magnifier windows and runs their follow and heartbeat ticks (issue #161, drag start
/// latency). The magnifier control paints by capturing the screen in its WM_PAINT, every 33 ms; on the bar's own thread
/// that work stood between a press and WinUI's PointerPressed, and a drag started 25-114 ms after the press.
/// <c>OPENSKYDIVE_MAG_THREAD=0</c> keeps the magnifier on the window's thread, as before.
/// </summary>
static class MagnifierThread
{
    [DllImport("Magnification.dll")] static extern bool MagInitialize();

    public static readonly bool Enabled = Environment.GetEnvironmentVariable("OPENSKYDIVE_MAG_THREAD") != "0";
    static readonly object gate = new();
    static DispatcherQueueController? controller;
    [ThreadStatic] static bool magReady;

    /// <summary>The queue magnifier work runs on: the dedicated thread, or <paramref name="ui"/> when it is off.</summary>
    public static DispatcherQueue QueueFor(DispatcherQueue ui) => Dedicated ?? ui;

    /// <summary>The dedicated thread's queue, started on first use; null when <see cref="Enabled"/> is false.</summary>
    public static DispatcherQueue? Dedicated
    {
        get
        {
            if (!Enabled) return null;
            lock (gate)
            {
                controller ??= DispatcherQueueController.CreateOnDedicatedThread();
                return controller.DispatcherQueue;
            }
        }
    }

    /// <summary>Runs <paramref name="work"/> on <paramref name="queue"/> and waits for it (the magnifier thread never waits on the UI).</summary>
    public static T Invoke<T>(DispatcherQueue queue, Func<T> work)
    {
        if (queue.HasThreadAccess) return work();
        T result = default!;
        Exception? error = null;
        using var done = new ManualResetEventSlim();
        if (!queue.TryEnqueue(DispatcherQueuePriority.High, () =>
            {
                try { result = work(); }
                catch (Exception ex) { error = ex; }
                finally { done.Set(); }
            }))
            throw new InvalidOperationException("magnifier thread is gone");
        done.Wait();
        if (error is not null) throw error;
        return result;
    }

    /// <summary>Runs <paramref name="work"/> on <paramref name="queue"/>: now when already there, else queued.</summary>
    public static void Post(DispatcherQueue queue, Action work)
    {
        if (queue.HasThreadAccess) work();
        else queue.TryEnqueue(() => work());
    }

    /// <summary>
    /// Initialises the Magnification API on the calling thread, the one that creates the magnifier windows. Called
    /// first on the bar's thread, MagSetColorEffect from this thread failed and the feed heartbeat went off (ROG b19).
    /// </summary>
    public static bool EnsureMagnification()
    {
        if (!magReady) magReady = MagInitialize();
        return magReady;
    }
}
