using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.UI.Composition;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml.Media;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Moves a liquid-glass window with the mouse, in place of the system move loop (issue #161).
/// The system loop moves the window on the first mouse message, while the compositor still shows the desktop copy
/// taken at the old place, so the first frames of a drag slid that stale copy across the screen. A drag here switches
/// the window to the live blur on the press and moves it only once that switch is on screen. The window always goes to
/// where the cursor says (its position at the press plus the cursor's travel since), so a move that comes before the
/// switch is shown is applied then, and a release before it still lands the window under the cursor.
/// The cursor and the button are read on every composition frame as well as on mouse messages: after a press the
/// app's input site can take the mouse capture back, and then no mouse message reaches this window until a later
/// click, so a drag that waited for them did not move (ROG run b4, 2026-12-24).
/// The travel is measured from where the press happened (the pointer event's own position), not from the cursor when
/// the press is handled: WinUI raises the press tens of ms late, after a fast flick has already moved on, and the window
/// then fell short by that first step (ROG runs b5 and b7: 160 of 200 px; GetMessagePos was just as late).
/// A flick can even be released before the press is handled (ROG run b8 at 150%: up 56 ms after the press, handled
/// after 65 ms). The release then lands the window where the queued button-up message says the cursor was, not where
/// it is now, so a click followed by a quick move away does not move the window.
/// </summary>
sealed class GlassDrag
{
    const uint WM_MOUSEMOVE = 0x0200, WM_LBUTTONUP = 0x0202, WM_CAPTURECHANGED = 0x0215, WM_POINTERUP = 0x0247;
    const uint PM_NOREMOVE = 0x0000;
    const uint SWP_NOSIZE = 0x0001, SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;
    const int VK_LBUTTON = 0x01, VK_RBUTTON = 0x02, SM_SWAPBUTTON = 23;
    const nuint SubclassId = 0x05D3;

    [DllImport("user32.dll")] static extern nint SetCapture(nint hwnd);
    [DllImport("user32.dll")] static extern nint GetCapture();
    [DllImport("user32.dll")] static extern bool GetWindowRect(nint hwnd, out HudWin32.RECT rect);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool PeekMessage(out Msg msg, nint hwnd, uint min, uint max, uint remove);

    [StructLayout(LayoutKind.Sequential)]
    struct Msg { public nint Hwnd; public uint Message; public nint WParam, LParam; public uint Time; public HudWin32.POINT Pt; public uint Private; }

    /// <summary>
    /// The window may move once the compositor has committed the switch (<see cref="Compositor.RequestCommitAsync"/>):
    /// the switch then reaches DWM before the move does, so DWM never shows the old copy at the new place. Counting
    /// composition frames instead raced: the frame callback runs before that frame's commit, and a flick that moved at
    /// once showed the old copy at the new place for one frame (ROG run b13, 150% dark, frame 1338). Waiting for a DWM
    /// frame after the commit as well (DwmFlush) cost up to one more refresh and caught no ghost the commit alone let
    /// through (ROG run b15). If no commit is reported within this time, the drag goes on without it.
    /// </summary>
    const int CommitWaitMs = 100;

    readonly nint hwnd;
    readonly Action enter, moved;
    readonly Action<bool> exit;
    readonly HudWin32.SubclassProc proc;
    bool active, shown, released, hasMoved, releasing;
    HudWin32.POINT startCursor;
    (int X, int Y) start, target, applied;
    long pressTicks, firstMoveTicks, systemPressTicks, lastFrameTicks;
    TimeSpan gcPaused;
    int generation;
    EventHandler<object>? rendering;
    readonly Compositor compositor;

    /// <param name="enter">Switches the window to the drag look (called on the press).</param>
    /// <param name="moved">Called once, right after the window first moves.</param>
    /// <param name="exit">Restores the window's look when the drag ends; true when the window moved.</param>
    public GlassDrag(nint hwnd, Compositor compositor, Action enter, Action moved, Action<bool> exit)
    {
        this.hwnd = hwnd;
        this.compositor = compositor;
        this.enter = enter;
        this.moved = moved;
        this.exit = exit;
        proc = OnMessage;
        PressTiming.Start();
    }

    public bool Active => active;

    /// <summary>Starts a drag from a left-button press on the window.</summary>
    /// <param name="press">Where the press happened, in DIPs from the window's content origin.</param>
    /// <param name="rasterScale">Physical pixels per DIP.</param>
    public void Begin(Windows.Foundation.Point press, double rasterScale)
    {
        if (active) return;
        if (!HudWin32.GetCursorPos(out var now) || !GetWindowRect(hwnd, out var rect)) return;
        startCursor = default;
        HudWin32.ClientToScreen(hwnd, ref startCursor);
        startCursor.X += (int)Math.Round(press.X * rasterScale);
        startCursor.Y += (int)Math.Round(press.Y * rasterScale);
        // A press is on this window; a position outside it is not the press's, so the cursor is the better start.
        if (startCursor.X < rect.Left || startCursor.X >= rect.Right || startCursor.Y < rect.Top || startCursor.Y >= rect.Bottom)
            startCursor = now;
        else if (startCursor.X != now.X || startCursor.Y != now.Y)
            LiquidGlass.Trace($"drag press at {startCursor.X},{startCursor.Y}; cursor already at {now.X},{now.Y}");
        active = true;
        shown = released = hasMoved = releasing = false;
        start = target = applied = (rect.Left, rect.Top);
        pressTicks = Stopwatch.GetTimestamp();
        firstMoveTicks = 0;
        lastFrameTicks = pressTicks;
        gcPaused = GC.GetTotalPauseDuration();
        // Where the press spent its time before this handler (system, UI thread queue, WinUI): PressTiming.
        LiquidGlass.Trace($"drag begin: {PressTiming.Describe(out systemPressTicks)}");
        using (PressTiming.Span("ui: drag capture"))
        {
            HudWin32.SetWindowSubclass(hwnd, proc, SubclassId, 0);
            HudWin32.ReleaseCapture();
            SetCapture(hwnd);
        }
        using (PressTiming.Span("ui: drag look switch")) enter();
        var gen = ++generation;
        var queue = DispatcherQueue.GetForCurrentThread();
        try { compositor.RequestCommitAsync().Completed = (_, _) => queue.TryEnqueue(DispatcherQueuePriority.High, () => Show(gen, "committed")); }
        catch (Exception ex) { LiquidGlass.Trace($"drag commit wait unavailable: {ex.Message}"); }
        rendering = OnRendering;
        CompositionTarget.Rendering += rendering;
        // The button may already be up (a short click, or a flick released before the press was handled).
        if (!ButtonDown()) { Track(); TrackRelease(); Release(); }
    }

    /// <summary>Drops a drag at once, without moving further or calling back (the window hides).</summary>
    public void Cancel()
    {
        if (!active) return;
        active = false;
        released = true;
        Unhook();
        HudWin32.RemoveWindowSubclass(hwnd, proc, SubclassId);
        if (GetCapture() == hwnd) HudWin32.ReleaseCapture();
        LiquidGlass.Trace("drag cancelled: window hidden");
    }

    void OnRendering(object? sender, object e)
    {
        if (PressTiming.On) NoteFrameGap();
        if (!released)
        {
            Track();
            // Read the cursor again once the button is seen up: a last move just before the release can land between
            // the read above and the button check, and the window then stopped one step short (ROG run b14, 150%
            // fast drag: 236,-79 of 270,-90).
            if (!ButtonDown()) { Track(); ReleaseSoon(); }
        }
        if (!shown && Ms(pressTicks) >= CommitWaitMs) Show(generation, "no commit reported");
        if (shown && released) Finish();
    }

    /// <summary>
    /// Ends the drag on the next dispatcher turn, never inside XAML's render tick: <see cref="TrackRelease"/> looks into the
    /// message queue, which also runs messages other threads have sent (the magnifier's), and XAML ends the app when one
    /// of those re-enters it during the tick (0x8000FFFF, crash dumps of 2026-12-31). The turn comes before the queued
    /// button-up is taken, so its place is still there to read.
    /// </summary>
    void ReleaseSoon()
    {
        if (releasing) return;
        releasing = true;
        var gen = generation;
        void End() { if (active && gen == generation && !released) { Track(); TrackRelease(); Release(); } }
        if (!DispatcherQueue.GetForCurrentThread().TryEnqueue(DispatcherQueuePriority.High, End)) releasing = false;
    }

    /// <summary>Trace only: a frame that came over 40 ms after the last one, and what held the thread meanwhile.</summary>
    void NoteFrameGap()
    {
        var now = Stopwatch.GetTimestamp();
        var gapMs = (now - lastFrameTicks) * 1000.0 / Stopwatch.Frequency;
        var gc = GC.GetTotalPauseDuration();
        if (gapMs > 40 && !released)
            LiquidGlass.Trace($"drag frame gap {gapMs:F1} ms ending {PressTiming.SinceSystemDown(systemPressTicks):F1} ms after the system press; gc pause {(gc - gcPaused).TotalMilliseconds:F1} ms; {PressTiming.During(lastFrameTicks, now, systemPressTicks)}");
        lastFrameTicks = now;
        gcPaused = gc;
    }

    /// <summary>The drag look is committed: let the window move.</summary>
    void Show(int gen, string why)
    {
        if (!active || shown || gen != generation) return;
        shown = true;
        LiquidGlass.Trace($"drag look on screen {Ms(pressTicks)} ms after the press ({why}), {PressTiming.SinceSystemDown(systemPressTicks):F1} ms after the system press");
        Apply();
        if (released) Finish();
    }

    internal static bool ButtonDown() => GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) != 0 ? VK_RBUTTON : VK_LBUTTON) < 0;

    nint OnMessage(nint h, uint msg, nint wParam, nint lParam, nuint id, nuint refData)
    {
        if (active)
        {
            switch (msg)
            {
                case WM_MOUSEMOVE:
                    Track();
                    return 0;
                case WM_LBUTTONUP:
                    Track();
                    Release();
                    return 0;
                case WM_CAPTURECHANGED:
                    // Losing the capture does not end the drag: the frame poll still follows the cursor and sees
                    // the release.
                    if (lParam != hwnd) LiquidGlass.Trace("drag capture taken by another window; polling the cursor");
                    break;
            }
        }
        return HudWin32.DefSubclassProc(h, msg, wParam, lParam);
    }

    void Track()
    {
        if (released || !HudWin32.GetCursorPos(out var p)) return;
        target = (start.X + p.X - startCursor.X, start.Y + p.Y - startCursor.Y);
        if (firstMoveTicks == 0 && target != start) firstMoveTicks = Stopwatch.GetTimestamp();
        Apply();
    }

    /// <summary>Aims at the cursor's position when the button went up, if that message is still queued.</summary>
    void TrackRelease()
    {
        if (released) return;
        if (!PeekMessage(out var m, 0, WM_LBUTTONUP, WM_LBUTTONUP, PM_NOREMOVE)
            && !PeekMessage(out m, 0, WM_POINTERUP, WM_POINTERUP, PM_NOREMOVE)) return;
        target = (start.X + m.Pt.X - startCursor.X, start.Y + m.Pt.Y - startCursor.Y);
        if (firstMoveTicks == 0 && target != start) firstMoveTicks = Stopwatch.GetTimestamp();
        LiquidGlass.Trace($"drag release queued at {m.Pt.X},{m.Pt.Y}");
        Apply();
    }

    void Apply()
    {
        if (!shown || target == applied) return;
        using (PressTiming.Span("ui: move window")) HudWin32.SetWindowPos(hwnd, 0, target.X, target.Y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        applied = target;
        if (hasMoved) return;
        hasMoved = true;
        LiquidGlass.Trace($"drag first move {Ms(firstMoveTicks)} ms after the cursor moved, {PressTiming.SinceSystemDown(systemPressTicks):F1} ms after the system press");
        using (PressTiming.Span("ui: first move callbacks")) moved();
    }

    void Release()
    {
        if (released) return;
        released = true;
        if (GetCapture() == hwnd) HudWin32.ReleaseCapture();
        if (shown) Finish();
    }

    void Finish()
    {
        if (!active) return;
        active = false;
        Unhook();
        HudWin32.RemoveWindowSubclass(hwnd, proc, SubclassId);
        if (GetCapture() == hwnd) HudWin32.ReleaseCapture();
        LiquidGlass.Trace($"drag end: moved={hasMoved} to {applied.X},{applied.Y} from {start.X},{start.Y}");
        exit(hasMoved);
    }

    void Unhook()
    {
        if (rendering is null) return;
        CompositionTarget.Rendering -= rendering;
        rendering = null;
    }

    static long Ms(long since) => since == 0 ? -1 : (Stopwatch.GetTimestamp() - since) * 1000 / Stopwatch.Frequency;
}
