using System.Diagnostics;
using System.Runtime.InteropServices;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Trace-only timing of a press on one clock (issue #161, drag start latency), on when <c>OPENSKYDIVE_GLASS_TRACE=1</c>:
/// when the system received the button-down (a low-level mouse hook on its own thread), when the UI thread took the
/// down message from its queue (a WH_GETMESSAGE hook on that thread), and what else ran on the UI thread meanwhile
/// (<see cref="Span"/>: magnifier paints, follows, heartbeats). Nothing is hooked when the trace is off.
/// </summary>
static class PressTiming
{
    const int WH_GETMESSAGE = 3, WH_MOUSE_LL = 14, PM_REMOVE = 1;
    const uint WM_LBUTTONDOWN = 0x0201, WM_NCLBUTTONDOWN = 0x00A1, WM_NCPOINTERDOWN = 0x0242, WM_POINTERDOWN = 0x0246;
    delegate nint HookProc(int code, nint wParam, nint lParam);
    [DllImport("user32.dll")] static extern nint SetWindowsHookEx(int id, HookProc proc, nint module, uint thread);
    [DllImport("user32.dll")] static extern nint CallNextHookEx(nint hook, int code, nint wParam, nint lParam);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, nint hwnd, uint min, uint max);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern nint GetModuleHandle(string? name);

    [StructLayout(LayoutKind.Sequential)]
    struct MSG { public nint Hwnd; public uint Message; public nint WParam, LParam; public uint Time; public int X, Y; public uint Private; }

    public static readonly bool On = Environment.GetEnvironmentVariable("OPENSKYDIVE_GLASS_TRACE") == "1";
    static HookProc? llProc, getProc;
    static long systemDown, threadDown;
    static string threadDownMessage = "";
    static readonly (long Start, long End, string Label)[] spans = new (long, long, string)[64];
    static int spanNext;

    /// <summary>Hooks the press clock for the calling (UI) thread; once per process.</summary>
    public static void Start()
    {
        if (!On || getProc is not null) return;
        getProc = OnGetMessage;
        SetWindowsHookEx(WH_GETMESSAGE, getProc, 0, GetCurrentThreadId());
        var t = new Thread(() =>
        {
            llProc = OnLowLevelMouse;
            SetWindowsHookEx(WH_MOUSE_LL, llProc, GetModuleHandle(null), 0);
            while (GetMessage(out _, 0, 0, 0) > 0) { }
        }) { IsBackground = true, Name = "press clock", Priority = ThreadPriority.Highest };
        t.Start();
    }

    static nint OnLowLevelMouse(int code, nint wParam, nint lParam)
    {
        if (code >= 0 && (uint)wParam == WM_LBUTTONDOWN) Volatile.Write(ref systemDown, Stopwatch.GetTimestamp());
        return CallNextHookEx(0, code, wParam, lParam);
    }

    static nint OnGetMessage(int code, nint wParam, nint lParam)
    {
        if (code >= 0 && wParam == PM_REMOVE)
        {
            var m = Marshal.PtrToStructure<MSG>(lParam);
            if (m.Message is WM_LBUTTONDOWN or WM_POINTERDOWN or WM_NCPOINTERDOWN or WM_NCLBUTTONDOWN
                && Volatile.Read(ref threadDown) < Volatile.Read(ref systemDown))
            {
                threadDown = Stopwatch.GetTimestamp();
                threadDownMessage = $"0x{m.Message:X4}";
            }
        }
        return CallNextHookEx(0, code, wParam, lParam);
    }

    /// <summary>Records how long a piece of UI-thread work took; use with <c>using</c>.</summary>
    public static SpanScope Span(string label) => new(On ? Stopwatch.GetTimestamp() : 0, label);

    public readonly struct SpanScope(long start, string label) : IDisposable
    {
        public void Dispose()
        {
            if (start == 0) return;
            var i = (Interlocked.Increment(ref spanNext) - 1) & (spans.Length - 1);
            spans[i] = (start, Stopwatch.GetTimestamp(), label);
        }
    }

    static double Ms(long from, long to) => (to - from) * 1000.0 / Stopwatch.Frequency;

    /// <summary>
    /// The press's way so far, for the trace when the press is handled (WinUI's PointerPressed): system → UI thread
    /// queue → handled, and the recorded UI-thread work that overlapped it (over 2 ms).
    /// </summary>
    public static string Describe(out long systemTicks)
    {
        systemTicks = Volatile.Read(ref systemDown);
        if (!On || systemTicks == 0) return "no press clock";
        var now = Stopwatch.GetTimestamp();
        var took = Volatile.Read(ref threadDown);
        var parts = new List<string>
        {
            took >= systemTicks
                ? $"system→thread {Ms(systemTicks, took):F1} ms ({threadDownMessage}), thread→handled {Ms(took, now):F1} ms"
                : "thread never took a down message",
            $"system→handled {Ms(systemTicks, now):F1} ms",
        };
        var lookBack = systemTicks - Stopwatch.Frequency / 10;
        foreach (var s in spans)
            if (s.Label is not null && s.End >= lookBack && s.Start <= now && Ms(s.Start, s.End) > 2)
                parts.Add($"{s.Label} {Ms(s.Start, s.End):F1} ms at {Ms(systemTicks, s.Start):+0.0;-0.0} ms");
        return string.Join("; ", parts);
    }

    /// <summary>Recorded work over 2 ms that overlapped [from, to], as offsets from the system press; trace only.</summary>
    public static string During(long from, long to, long systemTicks)
    {
        var parts = new List<string>();
        foreach (var s in spans)
            if (s.Label is not null && s.End >= from && s.Start <= to && Ms(s.Start, s.End) > 2)
                parts.Add($"{s.Label} {Ms(s.Start, s.End):F1} ms at {Ms(systemTicks, s.Start):+0.0;-0.0} ms");
        return parts.Count == 0 ? "no recorded work" : string.Join("; ", parts);
    }

    /// <summary>Milliseconds from the system's button-down to now, or -1 without a press clock.</summary>
    public static double SinceSystemDown(long systemTicks) =>
        !On || systemTicks == 0 ? -1 : Ms(systemTicks, Stopwatch.GetTimestamp());
}
