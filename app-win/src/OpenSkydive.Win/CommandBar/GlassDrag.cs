using System.Diagnostics;
using System.Runtime.InteropServices;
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
    [DllImport("user32.dll")] static extern bool ClientToScreen(nint hwnd, ref HudWin32.POINT point);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();
    [DllImport("user32.dll")] static extern bool PeekMessage(out Msg msg, nint hwnd, uint min, uint max, uint remove);

    [StructLayout(LayoutKind.Sequential)]
    struct Msg { public nint Hwnd; public uint Message; public nint WParam, LParam; public uint Time; public HudWin32.POINT Pt; public uint Private; }

    /// <summary>
    /// Composition frames to wait after the switch before the window may move; DwmFlush then waits for DWM to put the
    /// frame on screen. One is enough: with one, the switch was on screen 15-46 ms after the press and no drag of 20
    /// (100% to 150%, light and dark) showed the old copy at its start, while two cost about 17 ms more on every
    /// drag (switch on screen 45-67 ms after the press; ROG run b10). OPENSKYDIVE_DRAG_TICKS sets 1 to 4 for tests.
    /// </summary>
    static readonly int Ticks = int.TryParse(Environment.GetEnvironmentVariable("OPENSKYDIVE_DRAG_TICKS"), out var t) && t is >= 1 and <= 4 ? t : 1;

    readonly nint hwnd;
    readonly Action enter, moved;
    readonly Action<bool> exit;
    readonly HudWin32.SubclassProc proc;
    bool active, shown, released, hasMoved;
    HudWin32.POINT startCursor;
    (int X, int Y) start, target, applied;
    long pressTicks, firstMoveTicks;
    int ticksLeft;
    EventHandler<object>? rendering;

    /// <param name="enter">Switches the window to the drag look (called on the press).</param>
    /// <param name="moved">Called once, right after the window first moves.</param>
    /// <param name="exit">Restores the window's look when the drag ends; true when the window moved.</param>
    public GlassDrag(nint hwnd, Action enter, Action moved, Action<bool> exit)
    {
        this.hwnd = hwnd;
        this.enter = enter;
        this.moved = moved;
        this.exit = exit;
        proc = OnMessage;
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
        ClientToScreen(hwnd, ref startCursor);
        startCursor.X += (int)Math.Round(press.X * rasterScale);
        startCursor.Y += (int)Math.Round(press.Y * rasterScale);
        // A press is on this window; a position outside it is not the press's, so the cursor is the better start.
        if (startCursor.X < rect.Left || startCursor.X >= rect.Right || startCursor.Y < rect.Top || startCursor.Y >= rect.Bottom)
            startCursor = now;
        else if (startCursor.X != now.X || startCursor.Y != now.Y)
            LiquidGlass.Trace($"drag press at {startCursor.X},{startCursor.Y}; cursor already at {now.X},{now.Y}");
        active = true;
        shown = released = hasMoved = false;
        start = target = applied = (rect.Left, rect.Top);
        pressTicks = Stopwatch.GetTimestamp();
        firstMoveTicks = 0;
        HudWin32.SetWindowSubclass(hwnd, proc, SubclassId, 0);
        HudWin32.ReleaseCapture();
        SetCapture(hwnd);
        enter();
        ticksLeft = Ticks;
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
        if (!released)
        {
            Track();
            if (!ButtonDown()) { TrackRelease(); Release(); }
        }
        if (!shown)
        {
            if (--ticksLeft > 0) return;
            DwmFlush();
            shown = true;
            LiquidGlass.Trace($"drag look on screen {Ms(pressTicks)} ms after the press");
            Apply();
        }
        if (released) Finish();
    }

    static bool ButtonDown() => GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) != 0 ? VK_RBUTTON : VK_LBUTTON) < 0;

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
        HudWin32.SetWindowPos(hwnd, 0, target.X, target.Y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        applied = target;
        if (hasMoved) return;
        hasMoved = true;
        LiquidGlass.Trace($"drag first move {Ms(firstMoveTicks)} ms after the cursor moved");
        moved();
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
