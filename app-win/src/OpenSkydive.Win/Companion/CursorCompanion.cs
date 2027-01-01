using System.Diagnostics;
using Microsoft.UI.Dispatching;
using OpenSkydive.CommandBar;
using Windows.UI;

namespace OpenSkydive.Companion;

/// <summary>
/// Manages on-screen click-through agent cursors: one layered glass mark per active agent,
/// gliding smoothly to each <c>GET /events</c> step point in virtual-screen physical pixels.
/// </summary>
public sealed class CursorCompanion : IDisposable
{
    const double IdleTimeoutSec = 3.5;
    readonly DispatcherQueue dispatcher;
    readonly Dictionary<string, AgentCursorWindow> cursors = new(StringComparer.Ordinal);

    public CursorCompanion(DispatcherQueue dispatcher) => this.dispatcher = dispatcher;

    const int SpacingMs = 110;
    readonly HashSet<string> runCursors = new(StringComparer.Ordinal);
    readonly List<Flight> waiting = [];
    sealed record Flight(string Id, string Agent, ScreenPoint First, ScreenPoint Latest, bool FromBar);
    Func<(ScreenPoint Tip, uint Dpi)?>? departure;
    DispatcherQueueTimer? launchTimer;
    long lastDeparture;
    Task<Dictionary<CursorTint, AgentCursorWindow.Bitmap>>? glyphs;
    uint glyphDpi;

    internal void Launch(Func<(ScreenPoint Tip, uint Dpi)?> source)
    {
        departure = source;
        if (source() is { } at) PrepareGlyph(at.Dpi);
    }

    // The launch and landing use the same assigned tint, including collision fallbacks.
    async void PrepareGlyph(uint dpi)
    {
        if (glyphs is { IsFaulted: false } && glyphDpi == dpi) return;
        glyphDpi = dpi;
        var job = glyphs = Task.Run(() => FlightGlyph.RenderPalette(dpi));
        try { await job.ConfigureAwait(false); }
        catch (Exception ex) { Win.Shell.CrashLog.Write("cursor departure", ex); }
        dispatcher.TryEnqueue(() => { if (glyphs == job) DispatchNext(); });
    }

    void DispatchNext()
    {
        if (waiting.Count == 0) return;
        var source = departure?.Invoke();
        if (source is { } at)
        {
            if (glyphDpi != at.Dpi) { PrepareGlyph(at.Dpi); return; }
            if (glyphs is { IsCompleted: false }) return;
            var delay = SpacingMs - Stopwatch.GetElapsedTime(lastDeparture).TotalMilliseconds;
            if (lastDeparture != 0 && delay > 0)
            {
                if (launchTimer is null)
                {
                    launchTimer = dispatcher.CreateTimer();
                    launchTimer.IsRepeating = false;
                    launchTimer.Tick += (_, _) => DispatchNext();
                }
                if (!launchTimer.IsRunning)
                {
                    launchTimer.Interval = TimeSpan.FromMilliseconds(Math.Ceiling(delay));
                    launchTimer.Start();
                }
                return;
            }
        }
        var flight = waiting[0];
        waiting.RemoveAt(0);
        var cursor = Create(flight.Id, flight.Agent, flight.FromBar);
        if (source is { } origin && glyphs is { IsCompletedSuccessfully: true }
            && glyphs.Result.TryGetValue(cursor.Tint, out var glyph))
        {
            cursor.Depart(origin.Tip, flight.First, glyph);
            lastDeparture = Stopwatch.GetTimestamp();
        }
        cursor.Follow(flight.Agent, flight.Latest);
        cursor.DismissAfter(IdleTimeoutSec);
        if (waiting.Count > 0) DispatchNext();
    }

    /// <summary>The badge is gone: nothing departs until it shows again (<see cref="Launch"/>).</summary>
    internal void CancelLaunch()
    {
        departure = null;
        ClearWaiting();
    }

    void ClearWaiting()
    {
        launchTimer?.Stop();
        lastDeparture = 0;
        waiting.Clear();
    }

    AgentCursorWindow Create(string id, string agent, bool fromBar)
    {
        var tint = CursorTint.Assign(agent, cursors.Values.Select(c => c.Tint));
        var cursor = new AgentCursorWindow(dispatcher, tint, cursors.Count);
        cursor.Dismissed = () => { cursors.Remove(id); runCursors.Remove(id); };
        cursors[id] = cursor;
        if (fromBar) runCursors.Add(id);
        return cursor;
    }

    internal void Follow(string id, string agent, ScreenPoint? pointPx, bool fromBar, double idleTimeoutSec = IdleTimeoutSec)
    {
        // Planning and typing without a point must not create a cursor beside the physical mouse.
        var useBadge = fromBar || SideTasks.IsSide(id);
        var known = cursors.TryGetValue(id, out var cursor);
        if (useBadge && pointPx is null)
        {
            cursor?.DismissAfter(idleTimeoutSec); // one already on screen stays while its agent types
            return;
        }
        if (!known)
        {
            if (useBadge && departure is not null && pointPx is { } point)
            {
                var index = waiting.FindIndex(f => f.Id == id);
                if (index >= 0)
                {
                    waiting[index] = waiting[index] with { Latest = point, Agent = agent };
                    return;
                }
                waiting.Add(new Flight(id, agent, point, point, fromBar));
                if (waiting.Count == 1) DispatchNext();
                return;
            }
            cursor = Create(id, agent, fromBar);
        }
        cursor!.Follow(agent, pointPx);
        cursor.DismissAfter(idleTimeoutSec);
    }

    internal void EndSide(string id, bool ok)
    {
        // A parallel planner numbers its extra cursors after the task number, e.g. @2#3.
        var root = id.Split('#')[0];
        bool Belongs(string key) => key == root || key.StartsWith(root + "#", StringComparison.Ordinal);
        waiting.RemoveAll(f => Belongs(f.Id));
        foreach (var key in cursors.Keys.Where(Belongs).ToArray())
        {
            if (ok) cursors[key].DismissAfter(1.8);
            else if (cursors.Remove(key, out var cursor)) cursor.Dispose();
        }
    }

    // Keeps the departure point: a run restored after a failed Stop starts with its badge already up.
    internal void ClearRun()
    {
        ClearWaiting();
        foreach (var id in runCursors)
            if (cursors.Remove(id, out var cursor)) cursor.Dispose();
        runCursors.Clear();
    }

    internal void EndRun(bool stopped)
    {
        if (stopped) { ClearRun(); return; }
        CancelLaunch();
        foreach (var id in runCursors) cursors[id].DismissAfter(1.8);
    }

    public void Preview()
    {
        var (x, y, _, _) = HudPlacement.ComputePosition(_ => (600, 136));
        var midX = x + 300;
        var top = y;
        string[] agents = ["Claude Code", "DeepSeek", "Codex", "WorkBuddy", "Grok Bot", "Claude Code · plan 2"];
        for (var i = 0; i < agents.Length; i++)
        {
            var pt = new ScreenPoint(midX - 260 + (i % 3) * 200, top + 200 + (i / 3) * 90);
            Follow($"preview-{i}", agents[i], pt, fromBar: false, idleTimeoutSec: 30.0);
        }
    }

    public static Color AccentColor(string agent) => CursorTint.PreferredFor(agent).Color;

    public void Dispose()
    {
        ClearRun();
        foreach (var cursor in cursors.Values) cursor.Dispose();
        cursors.Clear();
    }
}
