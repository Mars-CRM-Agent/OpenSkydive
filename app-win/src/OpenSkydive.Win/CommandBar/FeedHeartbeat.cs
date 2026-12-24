using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Whether a <see cref="MagnifierSource"/> still follows the desktop after the first frame of a show (issue #137: on a
/// hybrid-GPU laptop the Magnification control stopped redrawing, and the bar kept a frozen copy of the window that had
/// been behind it until it closed). The feed alone cannot tell a frozen magnifier from a desktop that is simply still,
/// so once every <see cref="IntervalMs"/> the heartbeat changes the magnifier's own output: its colour effect toggles a
/// small offset (<see cref="NudgeLevels"/> grey levels, below what the eye sees), and a frame that differs from the last
/// one drawn must reach <see cref="Frame"/> within <see cref="AnswerMs"/>. A still desktop answers every probe; a
/// frozen magnifier or a capture that stopped delivering answers none. A probe counts as missed only while Windows is
/// composing the screen and the session is unlocked, so a display that sleeps or a lock screen is never taken for a
/// frozen feed. <c>OPENSKYDIVE_GLASS_FEED_FREEZE=hide|drop</c> (after <c>OPENSKYDIVE_GLASS_FEED_FREEZE_MS</c>, default
/// 3000) freezes a working feed for tests: hide stops the magnifier drawing, drop stops frames reaching the surface.
/// <c>OPENSKYDIVE_GLASS_HEARTBEAT=0</c> turns the heartbeat off.
/// </summary>
sealed class FeedHeartbeat : IDisposable
{
    public const int IntervalMs = 1000;
    /// <summary>A probe's answer took up to 800 ms on a still desktop (ROG, follow tick at about 4 Hz): room to spare.</summary>
    public const int AnswerMs = 1500;
    /// <summary>Missed probes in a row that make the feed stale; after a restart one more miss fails it.</summary>
    public const int Misses = 2;
    const int NudgeLevels = 2, Side = 16;
    /// <summary>Longest wait after a nudge is cleared for the magnifier's first frame drawn without it.</summary>
    const int SettleMs = 250;

    [StructLayout(LayoutKind.Sequential)] struct ColorEffect { [MarshalAs(UnmanagedType.ByValArray, SizeConst = 25)] public float[] M; }
    [DllImport("Magnification.dll")] static extern bool MagSetColorEffect(nint hwnd, ref ColorEffect effect);
    [DllImport("user32.dll")] static extern bool InvalidateRect(nint h, nint rect, bool erase);
    [DllImport("user32.dll")] static extern bool ShowWindow(nint h, int cmd);
    [DllImport("user32.dll")] static extern nint OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(nint desk);
    [DllImport("dwmapi.dll")] static extern int DwmGetCompositionTimingInfo(nint hwnd, nint info);

    /// <summary>Restart: the feed went stale, start it again (once); Fail: stale again with no probe answered since.</summary>
    public enum Verdict { Fine, Restart, Fail }

    static readonly string? freezeMode = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_FEED_FREEZE") is "hide" or "drop" ? Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_FEED_FREEZE") : null;
    static readonly int freezeAfterMs = int.TryParse(Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_FEED_FREEZE_MS"), out var f) ? Math.Max(0, f) : 3000;
    static long frozenSince = -1;
    static readonly bool off = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_HEARTBEAT") == "0";
    static readonly nint timing = Marshal.AllocHGlobal(512);

    readonly nint mag;
    readonly CanvasRenderTarget small;
    readonly Action? onAnswered;
    readonly object gate = new();
    byte[]? before;
    long nextProbeMs, answerByMs, composedAtNudge, firstFrameMs = -1, settleUntilMs;
    volatile bool waiting, answered, nudged;
    bool broken, restarted;
    int misses, sign = 1;

    /// <summary>
    /// True while a heartbeat colour nudge is on the magnifier, and after it is cleared until a frame drawn without it
    /// arrives (at most <see cref="SettleMs"/>): frames captured before the magnifier repainted still carry the nudge,
    /// and drawing them lit the whole bar by 2-3 grey levels for about 4 frames a second after each drag (ROG run b8).
    /// </summary>
    public bool SuppressDraw => nudged || Environment.TickCount64 < Interlocked.Read(ref settleUntilMs);

    public FeedHeartbeat(nint mag, CanvasDevice device, Action? onAnswered = null)
    {
        this.mag = mag;
        this.onAnswered = onAnswered;
        small = new CanvasRenderTarget(device, Side, Side, 96);
    }

    /// <summary>True once the frozen-feed test hook drops frames before they reach the surface.</summary>
    public static bool Dropping => freezeMode == "drop" && frozenSince >= 0;

    /// <summary>A new show: no probe in flight, the magnifier's colour back to normal, the first probe one interval out.</summary>
    public void Shown()
    {
        waiting = answered = false;
        misses = 0;
        Interlocked.Exchange(ref firstFrameMs, -1);
        if (nudged) SetNudge(false);
        nextProbeMs = Environment.TickCount64 + IntervalMs;
    }

    /// <summary>A frame was drawn (capture thread): keep its thumbnail, and answer a probe if it changed.</summary>
    public void Frame(CanvasBitmap bitmap, int w, int h)
    {
        Interlocked.CompareExchange(ref firstFrameMs, Environment.TickCount64, -1);
        if (off) return;
        lock (gate)
        {
            if (broken) return;
            using (var ds = small.CreateDrawingSession())
                ds.DrawImage(bitmap, new Rect(0, 0, Side, Side), new Rect(0, 0, w, h), 1, CanvasImageInterpolation.Linear);
            // The first frame like the one before the probe is drawn without the nudge: drawing may go on.
            if (Interlocked.Read(ref settleUntilMs) != 0 && before is not null && small.GetPixelBytes().AsSpan().SequenceEqual(before))
                Interlocked.Exchange(ref settleUntilMs, 0);
            if (!waiting || before is null) return;
            if (!small.GetPixelBytes().AsSpan().SequenceEqual(before))
            {
                answered = true;
                waiting = false;
                onAnswered?.Invoke();
            }
        }
    }

    /// <summary>Clears the probe colour nudge on the UI thread right after a probe answers so the magnifier never sits tinted.</summary>
    public void ClearNudge()
    {
        if (nudged && !broken) SetNudge(false);
    }

    /// <summary>Runs on the source's follow tick (UI thread): starts probes, reads their answers.</summary>
    public Verdict Tick()
    {
        var now = Environment.TickCount64;
        Freeze(now);
        if (off || broken || Interlocked.Read(ref firstFrameMs) < 0) return Verdict.Fine;
        if (answered)
        {
            answered = false;
            ClearNudge();
            if (misses > 0 || restarted) LiquidGlass.Trace("magnifier heartbeat answered again");
            misses = 0;
            restarted = false;
        }
        if (waiting && now >= answerByMs)
        {
            waiting = false;
            ClearNudge();
            if (!Composing() || Locked()) LiquidGlass.Trace("magnifier heartbeat unanswered while the screen is idle or locked, not counted");
            else if (++misses >= (restarted ? 1 : Misses))
            {
                LiquidGlass.Trace($"magnifier heartbeat missed {misses} in a row, {(restarted ? "failing" : "restarting the feed")}");
                misses = 0;
                if (restarted) return Verdict.Fail;
                restarted = true;
                return Verdict.Restart;
            }
            else { LiquidGlass.Trace("magnifier heartbeat missed"); nextProbeMs = now; }
        }
        if (!waiting && now >= nextProbeMs) Probe(now);
        return Verdict.Fine;
    }

    void Probe(long now)
    {
        nextProbeMs = now + IntervalMs;
        lock (gate)
        {
            before = small.GetPixelBytes();
            // Nudge towards the side with room: darker over a mostly light copy, lighter over a dark one.
            if (!nudged) sign = Mean(before) > 128 ? -1 : 1;
        }
        composedAtNudge = ComposedFrames();
        answerByMs = now + AnswerMs;
        waiting = true;
        if (!SetNudge(true)) { waiting = false; lock (gate) broken = true; LiquidGlass.Trace("magnifier colour effect refused, heartbeat off"); }
    }

    bool SetNudge(bool on)
    {
        var m = new float[25];
        for (var i = 0; i < 5; i++) m[i * 6] = 1;
        if (on) m[20] = m[21] = m[22] = sign * NudgeLevels / 255f;
        var effect = new ColorEffect { M = m };
        // On: suppress before the effect applies, so no nudged frame slips through. Off: keep suppressing until settled.
        if (on) nudged = true;
        if (!MagSetColorEffect(mag, ref effect)) { if (on) nudged = false; return false; }
        if (!on) { Interlocked.Exchange(ref settleUntilMs, Environment.TickCount64 + SettleMs); nudged = false; }
        InvalidateRect(mag, 0, false);
        return true;
    }

    static double Mean(byte[] bgra)
    {
        long sum = 0;
        for (var i = 0; i < bgra.Length; i += 4) sum += bgra[i] + bgra[i + 1] + bgra[i + 2];
        return sum / (bgra.Length / 4 * 3.0);
    }

    /// <summary>DWM composed a frame since the probe started (it composes nothing while the display is off).</summary>
    bool Composing() => ComposedFrames() != composedAtNudge;

    static long ComposedFrames()
    {
        Marshal.WriteInt32(timing, 0, 292); // sizeof(DWM_TIMING_INFO), packed
        if (DwmGetCompositionTimingInfo(0, timing) < 0) return -1;
        return Marshal.ReadInt64(timing, 56); // cFrame
    }

    /// <summary>The input desktop is not the user's (lock screen, UAC prompt): nothing under the bar is drawn.</summary>
    static bool Locked()
    {
        var desk = OpenInputDesktop(0, false, 0x0001); // DESKTOP_READOBJECTS
        if (desk == 0) return true;
        CloseDesktop(desk);
        return false;
    }

    /// <summary>The frozen-feed test hook: from <c>OPENSKYDIVE_GLASS_FEED_FREEZE_MS</c> after the first frame, for the rest of the run.</summary>
    void Freeze(long now)
    {
        var first = Interlocked.Read(ref firstFrameMs);
        if (freezeMode is null || first < 0) return;
        if (frozenSince < 0 && now - first >= freezeAfterMs)
        {
            frozenSince = now;
            LiquidGlass.Trace($"test hook: feed frozen ({freezeMode})");
        }
        if (frozenSince >= 0 && freezeMode == "hide") ShowWindow(mag, 0);
    }

    /// <summary>Called after the capture stopped; a frame still being handed over waits for the lock and is dropped.</summary>
    public void Dispose()
    {
        lock (gate) { broken = true; small.Dispose(); }
    }
}
