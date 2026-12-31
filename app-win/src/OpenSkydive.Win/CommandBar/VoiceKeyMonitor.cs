using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

public enum VoiceKeyChoice { LeftControl, RightControl, LeftAlt, RightAlt, Off }

/// <summary>
/// Watches a single modifier key globally via <c>WH_KEYBOARD_LL</c> and <c>WH_MOUSE_LL</c>
/// (Left Alt by default): tap (&lt; 400 ms) toggles voice mode; hold (&gt;= 400 ms) talks until
/// released; any other key or mouse button/wheel cancels the press. On a solo Alt release, an
/// unassigned mask key (0xE8) is injected ahead of Alt-up so Windows does not activate the active
/// window's menu bar or Office Ribbon KeyTips.
/// </summary>
public sealed class VoiceKeyMonitor : IDisposable
{
    const int WH_KEYBOARD_LL = 13;
    const int WH_MOUSE_LL = 14;
    const int WM_KEYDOWN = 0x0100;
    const int WM_KEYUP = 0x0101;
    const int WM_SYSKEYDOWN = 0x0104;
    const int WM_SYSKEYUP = 0x0105;
    const int WM_LBUTTONDOWN = 0x0201;
    const int WM_LBUTTONUP = 0x0202;
    const int WM_RBUTTONDOWN = 0x0204;
    const int WM_RBUTTONUP = 0x0205;
    const int WM_MBUTTONDOWN = 0x0207;
    const int WM_MBUTTONUP = 0x0208;
    const int WM_MOUSEWHEEL = 0x020A;
    const int WM_XBUTTONDOWN = 0x020B;
    const int WM_XBUTTONUP = 0x020C;
    const int WM_MOUSEHWHEEL = 0x020E;
    const uint LLKHF_INJECTED = 0x10;
    const uint VK_ESCAPE = 0x1B;
    const uint INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const ushort VK_MENU_MASK = 0xE8; // unassigned VK used to cancel SC_KEYMENU on solo Alt release
    const nuint MaskExtraInfoTag = 0x4F534B4D; // 'OSKM' tag so our own mask injection never re-enters the hook
    static readonly bool AllowInjected = Environment.GetEnvironmentVariable("OPENSKYDIVE_ALLOW_INJECTED_VOICE_KEY") == "1";
    static readonly TimeSpan HoldThreshold = TimeSpan.FromMilliseconds(400);

    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public nuint dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public INPUTUNION u; }
    [StructLayout(LayoutKind.Explicit)]
    struct INPUTUNION { [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public MOUSEINPUT mi; }
    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public nuint dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public nuint dwExtraInfo; }

    delegate nint LowLevelHookProc(int nCode, nint wParam, nint lParam);

    [DllImport("user32.dll", SetLastError = true)]
    static extern nint SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, nint hMod, uint dwThreadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(nint hhk);
    [DllImport("user32.dll")] static extern nint CallNextHookEx(nint hhk, int nCode, nint wParam, nint lParam);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint GetModuleHandle(string? lpModuleName);

    readonly DispatcherQueue dispatcher;
    // Keep input dispatch independent of the HUD, including the hold timer's state transitions.
    readonly DispatcherQueueController inputThread = DispatcherQueueController.CreateOnDedicatedThread();
    bool disposed;
    readonly LowLevelHookProc keyHookProc;
    readonly LowLevelHookProc mouseHookProc;
    readonly VoiceKeyState state = new();
    nint keyHook;
    nint mouseHook;
    DispatcherQueueTimer? holdTimer;

    public event Action? Tapped;
    public event Action? HoldStarted;
    public event Action? HoldEnded;
    public event Action? HoldAborted;
    /// <summary>Esc went down anywhere (HudWindow.Escape.cs checks whether the bar was in front and missed it).</summary>
    public event Action<long>? EscapePressed; // Environment.TickCount64 when the hook saw it, before the window did

    public VoiceKeyMonitor(DispatcherQueue dispatcher)
    {
        this.dispatcher = dispatcher;
        keyHookProc = KeyHookCallback;
        mouseHookProc = MouseHookCallback;
    }

    public void Watch(VoiceKeyChoice choice)
    {
        if (!disposed) inputThread.DispatcherQueue.TryEnqueue(() => WatchOnInputThread(choice));
    }

    void WatchOnInputThread(VoiceKeyChoice choice)
    {
        StopOnInputThread();
        uint targetVk = choice switch
        {
            VoiceKeyChoice.LeftControl => VoiceKeyState.VK_LCONTROL,
            VoiceKeyChoice.RightControl => VoiceKeyState.VK_RCONTROL,
            VoiceKeyChoice.LeftAlt => VoiceKeyState.VK_LMENU,
            VoiceKeyChoice.RightAlt => VoiceKeyState.VK_RMENU,
            _ => 0,
        };
        state.Reset(targetVk);
        if (targetVk == 0) return;
        var mod = GetModuleHandle(null);
        keyHook = SetWindowsHookEx(WH_KEYBOARD_LL, keyHookProc, mod, 0);
        mouseHook = SetWindowsHookEx(WH_MOUSE_LL, mouseHookProc, mod, 0);
    }

    public void Stop() => Watch(VoiceKeyChoice.Off);

    void StopOnInputThread()
    {
        if (keyHook != 0) { UnhookWindowsHookEx(keyHook); keyHook = 0; }
        if (mouseHook != 0) { UnhookWindowsHookEx(mouseHook); mouseHook = 0; }
        StopTimer();
        state.Reset(0);
    }

    nint KeyHookCallback(int nCode, nint wParam, nint lParam)
    {
        if (nCode >= 0)
        {
            var info = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam);
            if (info.dwExtraInfo != MaskExtraInfoTag && ((info.flags & LLKHF_INJECTED) == 0 || AllowInjected))
            {
                var msg = (int)wParam;
                var isDown = msg is WM_KEYDOWN or WM_SYSKEYDOWN;
                var isUp = msg is WM_KEYUP or WM_SYSKEYUP;
                if (isDown && info.vkCode == VK_ESCAPE) { var at = Environment.TickCount64; dispatcher.TryEnqueue(() => EscapePressed?.Invoke(at)); }
                if (isDown || isUp)
                {
                    var extMod = isDown && info.vkCode == state.TargetVk && AnyOtherModifierDown(state.TargetVk);
                    var outcome = state.OnKey(info.vkCode, isDown, info.scanCode, extMod);
                    ApplyOutcome(outcome);
                    if (outcome.MaskAltUp)
                    {
                        InjectMaskAndAltUp((ushort)state.TargetVk);
                        return 1;
                    }
                }
            }
        }
        return CallNextHookEx(keyHook, nCode, wParam, lParam);
    }

    nint MouseHookCallback(int nCode, nint wParam, nint lParam)
    {
        if (nCode >= 0)
        {
            var outcome = (int)wParam switch
            {
                WM_LBUTTONDOWN => state.OnMouseButton(1, true),
                WM_LBUTTONUP => state.OnMouseButton(1, false),
                WM_RBUTTONDOWN => state.OnMouseButton(2, true),
                WM_RBUTTONUP => state.OnMouseButton(2, false),
                WM_MBUTTONDOWN => state.OnMouseButton(3, true),
                WM_MBUTTONUP => state.OnMouseButton(3, false),
                WM_XBUTTONDOWN => state.OnMouseButton(4, true),
                WM_XBUTTONUP => state.OnMouseButton(4, false),
                WM_MOUSEWHEEL or WM_MOUSEHWHEEL => state.OnMouseWheel(),
                _ => default,
            };
            ApplyOutcome(outcome);
        }
        return CallNextHookEx(mouseHook, nCode, wParam, lParam);
    }

    void ApplyOutcome(VoiceKeyOutcome outcome)
    {
        if (outcome.CancelHoldTimer) StopTimer();
        if (outcome.StartHoldTimer) StartTimer();
        if (outcome.FireTap) dispatcher.TryEnqueue(() => Tapped?.Invoke());
        if (outcome.FireHoldEnd) dispatcher.TryEnqueue(() => HoldEnded?.Invoke());
        if (outcome.FireHoldAbort) dispatcher.TryEnqueue(() => HoldAborted?.Invoke());
    }

    void StartTimer()
    {
        StopTimer();
        holdTimer = inputThread.DispatcherQueue.CreateTimer();
        holdTimer.Interval = HoldThreshold;
        holdTimer.IsRepeating = false;
        holdTimer.Tick += (_, _) =>
        {
            if (state.OnHoldTimerFired()) dispatcher.TryEnqueue(() => HoldStarted?.Invoke());
        };
        holdTimer.Start();
    }

    void StopTimer()
    {
        holdTimer?.Stop();
        holdTimer = null;
    }

    static bool AnyOtherModifierDown(uint targetVk)
    {
        uint[] mods = [VoiceKeyState.VK_LCONTROL, VoiceKeyState.VK_RCONTROL, VoiceKeyState.VK_LMENU, VoiceKeyState.VK_RMENU, 0xA0, 0xA1, 0x5B, 0x5C];
        foreach (var vk in mods)
            if (vk != targetVk && (GetAsyncKeyState((int)vk) & 0x8000) != 0) return true;
        return false;
    }

    static void InjectMaskAndAltUp(ushort altVk)
    {
        var inputs = new INPUT[]
        {
            new() { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = VK_MENU_MASK, dwExtraInfo = MaskExtraInfoTag } } },
            new() { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = VK_MENU_MASK, dwFlags = KEYEVENTF_KEYUP, dwExtraInfo = MaskExtraInfoTag } } },
            new() { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = altVk, dwFlags = KEYEVENTF_KEYUP, dwExtraInfo = MaskExtraInfoTag } } },
        };
        SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<INPUT>());
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        inputThread.DispatcherQueue.TryEnqueue(StopOnInputThread);
        _ = inputThread.ShutdownQueueAsync();
    }
}
