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
sealed class MagnifierSource : IDisposable
{
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASSEX { public int cbSize; public uint style; public nint lpfnWndProc; public int cls, wnd; public nint hInstance, hIcon, hCursor, hbrBackground; public string? menu; public string className; public nint hIconSm; }
    delegate nint WndProc(nint h, uint m, nint w, nint l);

    [DllImport("Magnification.dll")] static extern bool MagInitialize();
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
    readonly DispatcherQueue queue;
    readonly Action<string> onFailed;
    readonly nint host, mag;
    readonly DispatcherQueueTimer tick;
    DispatcherQueueTimer? frameWatchdog;
    Direct3D11CaptureFramePool? pool;
    GraphicsCaptureSession? session;
    GraphicsCaptureItem? captureItem;
    (int X, int Y, int W, int H) placed;
    long lastFollowMs;
    int lastExcludedVersion = -1, blankFrames;
    bool disposed;
    readonly FeedPacing pacing = new();
    readonly FeedHeartbeat heartbeat;
    readonly BackdropLuma luma;

    public static bool TryInitialize()
    {
        if (ready) return true;
        if (!MagInitialize()) return false;
        var wc = new WNDCLASSEX
        {
            cbSize = Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = Marshal.GetFunctionPointerForDelegate(hostProc),
            hInstance = GetModuleHandle(null), className = HostClass,
        };
        RegisterClassEx(ref wc);
        return ready = true;
    }

    public MagnifierSource(DesktopFeed.Target target, CanvasDevice device, DispatcherQueue queue, Action<string> onFailed)
    {
        this.target = target;
        this.device = device;
        this.queue = queue;
        this.onFailed = onFailed;
        // Layered, click-through, no taskbar button, never activated.
        host = CreateWindowEx(0x00080000 | 0x00000020 | 0x00000080 | 0x08000000, HostClass, "OpenSkydive Glass Backdrop",
            0x80000000, 0, 0, 1, 1, 0, 0, GetModuleHandle(null), 0);
        SetLayeredWindowAttributes(host, 0, 255, 2);
        mag = CreateWindowEx(0, "Magnifier", "OpenSkydiveGlassMagnifier", 0x40000000 | 0x10000000, 0, 0, 1, 1, host, 0, GetModuleHandle(null), 0);
        // The bar and every magnifier window (its own included) stay out of what the magnifiers draw.
        lock (excluded) { excluded.Add(target.Hwnd); excluded.Add(host); excludedVersion++; }
        heartbeat = new FeedHeartbeat(mag, device);
        luma = new BackdropLuma(device, queue, target.Hwnd);
        tick = queue.CreateTimer();
        tick.Interval = TimeSpan.FromMilliseconds(33);
        tick.Tick += (_, _) => { Follow(); Beat(); };
    }

    /// <summary>Runs while the bar window is shown, stops (and hides the magnifier window) while it is hidden.</summary>
    public void SetActive(bool active)
    {
        if (disposed || active == tick.IsRunning) return;
        if (active)
        {
            try
            {
                // A new show starts with nothing current on the surface: the last frame is from where the window was
                // before and must not be refracted (users saw that stale copy smear across the bar as it opened).
                target.Frames = 0;
                blankFrames = 0;
                pacing.Shown();
                heartbeat.Shown();
                Follow();
                if (disposed) return;
                StartCapture();
                tick.Start();
                StartFrameWatchdog();
            }
            catch (Exception ex)
            {
                Fail($"capture start failed: {ex.Message}");
            }
        }
        else
        {
            tick.Stop();
            StopFrameWatchdog();
            ShowWindow(host, 0);
            StopCapture();
            placed = default;
            target.Frames = 0;
            ClearSurface();
            target.Stopped?.Invoke();
        }
    }

    void StartFrameWatchdog()
    {
        StopFrameWatchdog();
        frameWatchdog = queue.CreateTimer();
        frameWatchdog.Interval = TimeSpan.FromMilliseconds(1000);
        frameWatchdog.IsRepeating = false;
        frameWatchdog.Tick += (_, _) =>
        {
            if (!disposed && tick.IsRunning && target.Frames == 0)
                Fail("no backdrop frames arrived");
        };
        frameWatchdog.Start();
    }

    void StopFrameWatchdog() { frameWatchdog?.Stop(); frameWatchdog = null; }

    /// <summary>A feed that stopped following the desktop after its first frame (issue #137): start it again, or fail.</summary>
    void Beat()
    {
        var verdict = disposed ? FeedHeartbeat.Verdict.Fine : heartbeat.Tick();
        if (verdict == FeedHeartbeat.Verdict.Fail) Fail("stale backdrop: the desktop copy stopped following the desktop");
        else if (verdict == FeedHeartbeat.Verdict.Restart) { SetActive(false); SetActive(true); }
    }

    void Fail(string reason)
    {
        if (disposed) return;
        Dispose();
        onFailed(reason);
    }

    /// <summary>Moves the magnifier to the window now (a flight step or a resize), capped near 60 Hz during flight.</summary>
    public void FollowNow(bool force = false)
    {
        if (!tick.IsRunning) return;
        if (!force && Environment.TickCount64 - lastFollowMs < 15) return;
        Follow();
    }

    void ClearSurface()
    {
        try { using var ds = CanvasComposition.CreateDrawingSession(target.Surface); ds.Clear(Windows.UI.Color.FromArgb(0, 0, 0, 0)); }
        catch { }
    }

    void Follow()
    {
        if (disposed || !IsWindowVisible(target.Hwnd)) return;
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
            if (resized) SetWindowPos(mag, 0, 0, 0, w, h, 0x0010 | 0x0004);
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
        if (captureItem is null)
        {
            var factory = ActivationFactory.Get("Windows.Graphics.Capture.GraphicsCaptureItem");
            var interop = (IGraphicsCaptureItemInterop)Marshal.GetObjectForIUnknown(factory.ThisPtr);
            var itemPtr = interop.CreateForWindow(host, new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760"));
            captureItem = GraphicsCaptureItem.FromAbi(itemPtr);
            Marshal.Release(itemPtr);
        }
        var item = captureItem;
        pool = Direct3D11CaptureFramePool.CreateFreeThreaded(device, WinDX.DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, item.Size);
        session = pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled = false;
        session.IsBorderRequired = false;
        pool.FrameArrived += (sender, _) => Draw(sender);
        session.StartCapture();
        LiquidGlass.Trace($"magnifier capture started {item.Size.Width}x{item.Size.Height}");
    }

    void StopCapture()
    {
        session?.Dispose(); session = null;
        pool?.Dispose(); pool = null;
    }

    void Draw(Direct3D11CaptureFramePool sender)
    {
        using var frame = sender.TryGetNextFrame();
        if (frame is null || FeedHeartbeat.Dropping) return;
        using var bitmap = CanvasBitmap.CreateFromDirect3D11Surface(device, frame.Surface);
        var (w, h) = (frame.ContentSize.Width, frame.ContentSize.Height);
        if (w <= 0 || h <= 0) return;
        if (target.Frames == 0 && pacing.Hold()) return; // OPENSKYDIVE_GLASS_FEED_DELAY_MS test hook
        // The window grew or shrank: the pool must match it, or frames come cropped or padded.
        if (pool is { } p && (w != (int)bitmap.SizeInPixels.Width || h != (int)bitmap.SizeInPixels.Height)) p.Recreate(device, WinDX.DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, frame.ContentSize);
        if (target.Frames == 0 && Blank(bitmap, w, h)) return; // a black copy is never refracted (issue #146)
        if (target.Surface.SizeInt32.Width != w || target.Surface.SizeInt32.Height != h) CanvasComposition.Resize(target.Surface, new Size(w, h));
        using var ds = CanvasComposition.CreateDrawingSession(target.Surface, new Rect(0, 0, w, h), 96);
        ds.DrawImage(bitmap, new Rect(0, 0, w, h), new Rect(0, 0, w, h));
        heartbeat.Frame(bitmap, w, h);
        luma.Frame(bitmap, w, h);
        if (target.Frames++ != 0) return;
        var verdict = pacing.FirstFrame();
        LiquidGlass.Trace($"magnifier first frame {w}x{h} after {verdict.Ms} ms");
        queue.TryEnqueue(() =>
        {
            if (disposed) return;
            if (verdict.TooSlow) { Fail($"slow backdrop feed: first frame after {verdict.Ms} ms"); return; }
            target.FirstFrame?.Invoke();
        });
    }

    /// <summary>A blank frame before the first with content is not drawn; <see cref="BlankFrame.Limit"/> in a row turn liquid glass off.</summary>
    bool Blank(CanvasBitmap bitmap, int w, int h)
    {
        int bw = Math.Min(w, (int)bitmap.SizeInPixels.Width), bh = Math.Min(h, (int)bitmap.SizeInPixels.Height);
        if (!BlankFrame.IsBlank(bitmap.GetPixelBytes(0, 0, bw, bh), bw, bh)) { blankFrames = 0; return false; }
        if (++blankFrames == 1) LiquidGlass.Trace("magnifier blank frame, not drawn");
        if (blankFrames == BlankFrame.Limit) queue.TryEnqueue(() => Fail($"blank backdrop: {BlankFrame.Limit} black frames"));
        return true;
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        tick.Stop();
        StopFrameWatchdog();
        StopCapture();
        heartbeat.Dispose();
        luma.Dispose();
        captureItem = null;
        lock (excluded) { excluded.Remove(target.Hwnd); excluded.Remove(host); excludedVersion++; }
        DestroyWindow(host);
    }
}
