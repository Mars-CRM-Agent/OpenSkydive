using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.UI.Composition;
using Microsoft.UI.Composition;
using Microsoft.UI.Dispatching;
using Windows.Foundation;
using Windows.Graphics.Capture;
using WinRT;
using WinDX = Windows.Graphics.DirectX;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The desktop behind one bar window without hiding that window from screenshots: a click-through window right under
/// the bar holds a Magnification API control that draws the screen behind it with the bar's windows filtered out
/// (MagSetWindowFilterList), and Windows.Graphics.Capture of that window feeds the glass. The bar stays visible to
/// screen recordings; only the magnifier sees past it.
/// </summary>
sealed partial class MagnifierSource : IDisposable
{
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASSEX { public int cbSize; public uint style; public nint lpfnWndProc; public int cls, wnd; public nint hInstance, hIcon, hCursor, hbrBackground; public string? menu; public string className; public nint hIconSm; }
    delegate nint WndProc(nint h, uint m, nint w, nint l);

    [DllImport("Magnification.dll")] static extern bool MagSetWindowSource(nint hwnd, RECT rect);
    [DllImport("Magnification.dll")] static extern bool MagSetWindowFilterList(nint hwnd, uint mode, int count, nint[] list);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassEx(ref WNDCLASSEX wc);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern nint CreateWindowEx(uint ex, string cls, string? name, uint style, int x, int y, int w, int h, nint parent, nint menu, nint inst, nint param);
    [DllImport("user32.dll")] static extern nint DefWindowProc(nint h, uint m, nint w, nint l);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint h);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(nint h, uint key, byte alpha, uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(nint h, nint after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(nint h, int cmd);
    [DllImport("user32.dll")] static extern bool InvalidateRect(nint h, nint rect, bool erase);
    [DllImport("user32.dll")] static extern bool ClientToScreen(nint h, ref POINT p);
    [DllImport("user32.dll")] static extern bool GetClientRect(nint h, out RECT r);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint h);
    [DllImport("kernel32.dll")] static extern nint GetModuleHandle(string? name);

    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IGraphicsCaptureItemInterop
    {
        nint CreateForWindow(nint window, in Guid iid);
        nint CreateForMonitor(nint monitor, in Guid iid);
    }

    const string HostClass = "OpenSkydiveGlassMagnifierHost";
    static readonly WndProc hostProc = DefWindowProc;
    static bool ready;
    static readonly List<nint> excluded = [];
    static int excludedVersion;

    readonly DesktopFeed.Target target;
    readonly CanvasDevice device;
    /// <summary>The magnifier's own thread (<see cref="MagnifierThread"/>): its windows, timers and paint.</summary>
    readonly DispatcherQueue queue;
    /// <summary>The bar window's thread: surface resizes and the callbacks to the window.</summary>
    readonly DispatcherQueue ui;
    static readonly string lane = MagnifierThread.Enabled ? "mag" : "ui";
    readonly Action<string> onFailed;
    readonly nint host, mag;
    readonly DispatcherQueueTimer tick;
    DispatcherQueueTimer? frameWatchdog;
    Direct3D11CaptureFramePool? pool;
    GraphicsCaptureSession? session;
    GraphicsCaptureItem? captureItem;
    (int X, int Y, int W, int H) placed;
    long lastFollowMs;
    bool requested; // UI thread only, unlike active on the magnifier thread
    int lastExcludedVersion = -1, blankFrames;
    bool active, disposed, resumingFromMove;
    readonly FeedPacing pacing = new();
    readonly FeedHeartbeat heartbeat;
    readonly ResumeGate gate;
    readonly BackdropLuma luma;
    static readonly HudWin32.SubclassProc timePaint = (h, m, w, l, _, _) =>
    {
        if (m != 0x000F /* WM_PAINT */) return HudWin32.DefSubclassProc(h, m, w, l);
        using (PressTiming.Span(lane + ": magnifier paint")) return HudWin32.DefSubclassProc(h, m, w, l);
    };

    public static bool TryInitialize()
    {
        if (ready) return true;
        // The Magnification API starts on the thread that owns the magnifier windows.
        if (MagnifierThread.Dedicated is { HasThreadAccess: false } mags) return MagnifierThread.Invoke(mags, TryInitialize);
        if (!MagnifierThread.EnsureMagnification()) return false;
        var wc = new WNDCLASSEX
        {
            cbSize = Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = Marshal.GetFunctionPointerForDelegate(hostProc),
            hInstance = GetModuleHandle(null), className = HostClass,
        };
        RegisterClassEx(ref wc);
        return ready = true;
    }

    /// <summary>Runs on <see cref="MagnifierThread.QueueFor"/>(<paramref name="ui"/>): use <see cref="Create"/>.</summary>
    MagnifierSource(DesktopFeed.Target target, CanvasDevice device, DispatcherQueue ui, Action<string> onFailed)
    {
        this.target = target;
        this.device = device;
        this.ui = ui;
        queue = MagnifierThread.QueueFor(ui);
        this.onFailed = onFailed;
        // Layered, click-through, no taskbar button, alpha 1/255 (invisible on screen; WGC still captures full opacity).
        host = CreateWindowEx(0x00080000 | 0x00000020 | 0x00000080 | 0x08000000, HostClass, "OpenSkydive Glass Backdrop",
            0x80000000, 0, 0, 1, 1, 0, 0, GetModuleHandle(null), 0);
        SetLayeredWindowAttributes(host, 0, 1, 2);
        mag = CreateWindowEx(0, "Magnifier", "OpenSkydiveGlassMagnifier", 0x40000000 | 0x10000000, 0, 0, 1, 1, host, 0, GetModuleHandle(null), 0);
        // The bar and every magnifier window (its own included) stay out of what the magnifiers draw.
        lock (excluded) { excluded.Add(target.Hwnd); excluded.Add(host); excludedVersion++; }
        heartbeat = new FeedHeartbeat(mag, device, () => queue.TryEnqueue(() => { if (!disposed) heartbeat.ClearNudge(); }));
        gate = new ResumeGate(device);
        luma = new BackdropLuma(device, ui, target.Hwnd);
        tick = queue.CreateTimer();
        tick.Interval = TimeSpan.FromMilliseconds(33);
        tick.Tick += (_, _) =>
        {
            using (PressTiming.Span(lane + ": magnifier follow")) Follow();
            using (PressTiming.Span(lane + ": heartbeat")) Beat();
        };
        if (PressTiming.On) HudWin32.SetWindowSubclass(mag, timePaint, 0x05D4, 0);
        queue.TryEnqueue(DispatcherQueuePriority.Low, Prewarm);
    }

    /// <summary>Creates the source on the magnifier's thread, waiting for it.</summary>
    public static MagnifierSource Create(DesktopFeed.Target target, CanvasDevice device, DispatcherQueue ui, Action<string> onFailed) =>
        MagnifierThread.Invoke(MagnifierThread.QueueFor(ui), () => new MagnifierSource(target, device, ui, onFailed));

    /// <summary>Runs while the bar window is shown and stops while it is hidden; a hide may <paramref name="park"/> the session (MagnifierSource.Park.cs).</summary>
    public void SetActive(bool active, bool afterMove = false, bool park = false)
    {
        if (!queue.HasThreadAccess)
        {
            if (requested == active) return;
            requested = active;
            // Queued in call order, so a stop then a start from the window's thread stay two turns apart here too.
            queue.TryEnqueue(() =>
            {
                try { SetActive(active, afterMove, park); }
                catch (Exception ex) { Fail($"backdrop capture refused: {ex.Message}"); }
            });
            return;
        }
        if (disposed || active == this.active) return;
        if (active)
        {
            // Mark active before StartCapture: CreateForWindow pumps messages on the STA thread, so a queued
            // reconcile can run before StartCapture returns and must not start a second capture session.
            this.active = true;
            try
            {
                SummonTiming.Mark("feed-start");
                target.Frames = 0;
                blankFrames = 0;
                // A new show starts with nothing current on the surface: the last frame is from where the window was before and
                // must not be refracted. A resume after a drag waits for the magnifier's first frame from the new place
                // (ResumeGate) and keeps the slow-feed budget out of it.
                resumingFromMove = afterMove;
                if (!afterMove) pacing.Shown();
                heartbeat.Shown();
                if (afterMove) gate.Arm();
                var resumed = session is not null && Preshow();
                Follow();
                if (disposed || !this.active) return;
                if (resumed) Resume();
                else { Volatile.Write(ref shownAt, 0); StartCapture(); }
                SummonTiming.Mark("capture-started");
                if (disposed || !this.active) { StopCapture(); return; }
                tick.Start();
                StartFrameWatchdog();
            }
            catch (Exception ex)
            {
                this.active = false;
                Fail($"capture start failed: {ex.Message}");
            }
        }
        else
        {
            this.active = false;
            tick.Stop();
            StopFrameWatchdog();
            ShowWindow(host, 0);
            if (!park) StopCapture(); else lock (captureGate) { } // parked: let a frame being drawn finish before the reset
            gate.Reset();
            placed = default;
            target.Frames = 0;
            ClearSurface();
            if (target.Stopped is { } stopped) MagnifierThread.Post(ui, stopped);
        }
    }

    /// <summary>A feed that stopped following the desktop after its first frame (issue #137): start it again, or fail.</summary>
    void Beat()
    {
        var verdict = disposed ? FeedHeartbeat.Verdict.Fine : heartbeat.Tick();
        if (verdict == FeedHeartbeat.Verdict.Fail) Fail("stale backdrop: the desktop copy stopped following the desktop");
        else if (verdict == FeedHeartbeat.Verdict.Restart) { SetActive(false); SetActive(true); }
    }

    void Fail(string reason)
    {
        if (!queue.HasThreadAccess) { queue.TryEnqueue(() => Fail(reason)); return; }
        if (disposed) return;
        Dispose();
        MagnifierThread.Post(ui, () => onFailed(reason));
    }

    /// <summary>Moves the magnifier to the window now (a flight step or a resize), capped near 60 Hz during flight.</summary>
    public void FollowNow(bool force = false)
    {
        if (!queue.HasThreadAccess) { queue.TryEnqueue(DispatcherQueuePriority.High, () => FollowNow(force)); return; }
        if (!tick.IsRunning) return;
        if (!force && Environment.TickCount64 - lastFollowMs < 15) return;
        Follow();
    }

    void Follow()
    {
        // Paused for a drag: the source stays at the place of the last frame drawn, so frames still coming from it are
        // the ones ResumeGate recognises when the capture starts again.
        if (disposed || target.Paused || !IsWindowVisible(target.Hwnd)) return;
        var p = new POINT();
        ClientToScreen(target.Hwnd, ref p);
        GetClientRect(target.Hwnd, out var rc);
        int w = rc.R - rc.L, h = rc.B - rc.T;
        if (w <= 0 || h <= 0) return;
        nint[]? list = null;
        lock (excluded)
        {
            if (lastExcludedVersion != excludedVersion)
            {
                list = [.. excluded];
                lastExcludedVersion = excludedVersion;
            }
        }
        if (list is not null) MagSetWindowFilterList(mag, 0, list.Length, list); // MW_FILTERMODE_EXCLUDE
        if (placed != (p.X, p.Y, w, h))
        {
            var resized = placed.W != w || placed.H != h;
            placed = (p.X, p.Y, w, h);
            // Right under the bar window (SWP_NOACTIVATE | SWP_SHOWWINDOW), the control filling it.
            SetWindowPos(host, target.Hwnd, p.X, p.Y, w, h, 0x0010 | 0x0040 | (resized ? 0u : 0x0001u));
            if (resized) { SetWindowPos(mag, 0, 0, 0, w, h, 0x0010 | 0x0004); Presize(w, h); }
        }
        if (!MagSetWindowSource(mag, new RECT { L = p.X, T = p.Y, R = p.X + w, B = p.Y + h }))
        {
            Fail("MagSetWindowSource failed");
            return;
        }
        InvalidateRect(mag, 0, false);
        lastFollowMs = Environment.TickCount64;
    }

    void StartCapture()
    {
        if (starting) return; // a show while Prewarm's calls pump messages: that session is the one it needs
        starting = true;
        try { StartSession(); } finally { starting = false; }
    }

    void StartSession()
    {
        var item = CaptureItem();
        var newPool = Direct3D11CaptureFramePool.CreateFreeThreaded(device, WinDX.DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, placed.W > 0 ? new Windows.Graphics.SizeInt32 { Width = placed.W, Height = placed.H } : item.Size);
        var newSession = newPool.CreateCaptureSession(item);
        newSession.IsCursorCaptureEnabled = false;
        newSession.IsBorderRequired = false;
        newPool.FrameArrived += (sender, _) => Draw(sender);
        lock (captureGate) { pool = newPool; session = newSession; }
        newSession.StartCapture();
        LiquidGlass.Trace($"magnifier capture started {item.Size.Width}x{item.Size.Height}");
    }

    void StopCapture()
    {
        GraphicsCaptureSession? s; Direct3D11CaptureFramePool? p;
        lock (captureGate) { (s, p) = (session, pool); session = null; pool = null; } // never inside a frame's Recreate (MagnifierSource.Draw.cs)
        s?.Dispose();
        p?.Dispose();
    }

    public void Dispose()
    {
        // The windows and timers belong to the magnifier's thread.
        if (!queue.HasThreadAccess) { queue.TryEnqueue(Dispose); return; }
        if (disposed) return;
        disposed = true;
        active = false;
        tick.Stop();
        StopFrameWatchdog();
        StopCapture();
        heartbeat.Dispose();
        gate.Dispose();
        luma.Dispose();
        captureItem = null;
        lock (excluded) { excluded.Remove(target.Hwnd); excluded.Remove(host); excludedVersion++; }
        DestroyWindow(host);
    }
}
