using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Keeps the screen board with its page on Windows (docs/screen-board.md; founder 2026-12-23: hide while another
/// window is in front, clear when the page scrolls or moves, and say so in the bar), the twin of BoardWatch.swift.
/// Every quarter second it walks the window z-order: the board shows only while its anchor window is the topmost
/// ordinary window (not ours, not a tool window, not cloaked), and a frame that moved by more than a few pixels
/// clears it. A low-level mouse hook, installed only while a board is up, observes the wheel over the page (nothing
/// is consumed): the board clears once the net wheel passes <see cref="WheelLimit"/>, so a slight touch of a
/// precision touchpad does not. Keys are polled (no hook): Esc clears anywhere; Page Up/Down, Home, End, Space and
/// the arrows clear it while the page is in front. A board with no anchor stays until cleared.
/// </summary>
internal sealed class BoardWatch
{
    public enum Reason { User, Scrolled, Moved }

    /// <summary>Net wheel delta that clears the board, about 12 px of page (a notch is 120; docs/screen-board.md has the measurements).</summary>
    public const int WheelLimit = 15;
    /// <summary>Frame change, in physical pixels, that counts as a move.</summary>
    const int MoveLimit = 6;
    static readonly int[] PageKeys = [0x21, 0x22, 0x23, 0x24, 0x20, 0x26, 0x28]; // Page Up/Down, End, Home, Space, Up, Down

    readonly BoardOverlay overlay;
    readonly DispatcherQueue dispatcher;
    readonly Action<Reason> onClear;
    DispatcherQueueTimer? windowTimer, keyTimer;
    readonly HashSet<int> down = [];
    nint hook;
    HookProc? proc;
    int net;

    public BoardWatch(BoardOverlay overlay, DispatcherQueue dispatcher, Action<Reason> onClear)
    {
        this.overlay = overlay; this.dispatcher = dispatcher; this.onClear = onClear;
    }

    public void Start()
    {
        net = 0;
        if (windowTimer is not null) return;
        windowTimer = dispatcher.CreateTimer();
        windowTimer.Interval = TimeSpan.FromMilliseconds(250);
        windowTimer.Tick += (_, _) => Check();
        windowTimer.Start();
        foreach (var k in PageKeys.Append(0x1B)) if ((GetAsyncKeyState(k) & 0x8000) != 0) down.Add(k);
        keyTimer = dispatcher.CreateTimer();
        keyTimer.Interval = TimeSpan.FromMilliseconds(40);
        keyTimer.Tick += (_, _) => Keys();
        keyTimer.Start();
        proc = MouseHook;
        hook = SetWindowsHookEx(14, proc, GetModuleHandle(null), 0); // WH_MOUSE_LL
    }

    public void Stop()
    {
        windowTimer?.Stop(); windowTimer = null;
        keyTimer?.Stop(); keyTimer = null;
        if (hook != 0) { UnhookWindowsHookEx(hook); hook = 0; }
        down.Clear();
        net = 0;
    }

    void Clear(Reason reason)
    {
        overlay.Clear();
        Stop();
        onClear(reason);
    }

    RECT? Frame(nint h) => DwmGetWindowAttribute(h, 9, out RECT r, Marshal.SizeOf<RECT>()) == 0 ? r : null;

    /// <summary>The front ordinary window: visible, not minimised, not always-on-top (a toast or another app's floating bar
    /// is never the page losing the front) unless it is the page itself, not a tool window, not cloaked, not ours, and
    /// on screen: a window that shows nowhere (another job's hidden test window above the page in z-order, ROG
    /// 2026-12-24) is not in front of anything, and taking it for the front hid every board.</summary>
    nint Front(nint page)
    {
        var me = (uint)Environment.ProcessId;
        for (var h = GetTopWindow(0); h != 0; h = GetWindow(h, 2))
        {
            if (!IsWindowVisible(h) || IsIconic(h)) continue;
            var ex = GetWindowLong(h, -20);
            if ((ex & 0x80) != 0 || (ex & 0x08000000) != 0 || ((ex & 0x8) != 0 && h != page)) continue; // tool, no-activate, topmost
            if (DwmGetWindowAttribute(h, 14, out int cloaked, 4) == 0 && cloaked != 0) continue;
            GetWindowThreadProcessId(h, out var pid);
            if (pid == me || Frame(h) is not { } f || f.R - f.L <= 120 || f.B - f.T <= 120 || !Shows(h, f)) continue;
            return h;
        }
        return 0;
    }

    /// <summary>Whether the window is what the screen shows at one of nine points inside its frame.</summary>
    static bool Shows(nint h, RECT f)
    {
        for (var i = 1; i <= 3; i++)
            for (var j = 1; j <= 3; j++)
            {
                var p = new PT { X = f.L + (f.R - f.L) * i / 4, Y = f.T + (f.B - f.T) * j / 4 };
                var at = WindowFromPoint(p);
                if (at != 0 && GetAncestor(at, 2) == h) return true; // GA_ROOT
            }
        return false;
    }

    void Check()
    {
        if (overlay.IsEmpty) { Stop(); return; }
        if (overlay.Anchor is not { } a) { overlay.SetHidden(false); return; }
        var h = (nint)a.Window;
        if (!IsWindow(h) || !IsWindowVisible(h) || IsIconic(h) || Frame(h) is not { } f) { Hide(true, h, 0); return; }
        if (Math.Abs(f.L - a.X) > MoveLimit || Math.Abs(f.T - a.Y) > MoveLimit || Math.Abs(f.R - f.L - a.Width) > MoveLimit || Math.Abs(f.B - f.T - a.Height) > MoveLimit)
        { Clear(Reason.Moved); return; }
        var front = Front(h);
        Hide(front != h, h, front);
    }

    /// <summary>Hides or shows the board; each change is logged with the window judged in front, for field reports.</summary>
    void Hide(bool hide, nint anchor, nint front)
    {
        if (hide == overlay.Hidden) return;
        uint pid = 0;
        if (front != 0) GetWindowThreadProcessId(front, out pid);
        CrashLog.Write($"board: {(hide ? "hidden" : "shown")}; anchor 0x{anchor:x}, front 0x{front:x} (pid {pid})", null);
        overlay.SetHidden(hide);
    }

    void Keys()
    {
        foreach (var k in PageKeys.Append(0x1B))
        {
            var pressed = (GetAsyncKeyState(k) & 0x8000) != 0;
            if (!pressed) { down.Remove(k); continue; }
            if (!down.Add(k)) continue; // held: counted once
            if (k == 0x1B) { Clear(Reason.User); return; }
            if (overlay.Anchor is { } a && !overlay.Hidden && Front((nint)a.Window) == (nint)a.Window) { Clear(Reason.Scrolled); return; }
        }
    }

    nint MouseHook(int code, nint wParam, nint lParam)
    {
        if (code >= 0 && (wParam == 0x020A || wParam == 0x020E)) // WM_MOUSEWHEEL, WM_MOUSEHWHEEL
        {
            var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
            var delta = (short)((info.mouseData >> 16) & 0xFFFF);
            dispatcher.TryEnqueue(() => Wheel(delta, info.pt.X, info.pt.Y));
        }
        return CallNextHookEx(hook, code, wParam, lParam);
    }

    void Wheel(int delta, int x, int y)
    {
        if (overlay.Anchor is not { } a || overlay.Hidden || x < a.X || y < a.Y || x > a.X + a.Width || y > a.Y + a.Height) return;
        net += delta;
        // A slight scroll moves the drawings with the page: a notch (120) scrolls about 100 pixels at 100% in browsers
        // and document viewers. Past the limit the page may have moved otherwise (smooth scrolling, a jump), so it clears.
        if (Math.Abs(net) > WheelLimit) Clear(Reason.Scrolled);
        else overlay.SetOffset((int)Math.Round(net * 100.0 / 120 * Math.Max(1, GetDpiForWindow((nint)a.Window) / 96.0)));
    }

    delegate nint HookProc(int code, nint wParam, nint lParam);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT { public PT pt; public uint mouseData, flags, time; public nint extra; }
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(nint h);
    [DllImport("user32.dll", SetLastError = true)] static extern nint SetWindowsHookEx(int id, HookProc proc, nint mod, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(nint h);
    [DllImport("user32.dll")] static extern nint CallNextHookEx(nint h, int code, nint w, nint l);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint GetModuleHandle(string? name);
    [DllImport("user32.dll")] static extern nint GetTopWindow(nint h);
    [DllImport("user32.dll")] static extern nint WindowFromPoint(PT p);
    [DllImport("user32.dll")] static extern nint GetAncestor(nint h, uint flags);
    [DllImport("user32.dll")] static extern nint GetWindow(nint h, uint cmd);
    [DllImport("user32.dll")] static extern bool IsWindow(nint h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint h);
    [DllImport("user32.dll")] static extern bool IsIconic(nint h);
    [DllImport("user32.dll")] static extern int GetWindowLong(nint h, int i);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint h, out uint pid);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(nint h, int a, out RECT r, int n);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(nint h, int a, out int v, int n);
}
