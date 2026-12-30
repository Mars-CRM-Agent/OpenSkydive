using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.UI.Composition;
using Windows.Foundation;
using Windows.Graphics.Capture;
using WinDX = Windows.Graphics.DirectX;

namespace OpenSkydive.CommandBar;

/// <summary>Drawing captured frames into the glass surface (<see cref="MagnifierSource"/>).</summary>
sealed partial class MagnifierSource
{
    /// <summary>
    /// The capture pool's thread draws into the surface; the window's thread resizes and clears it. Never both at once.
    /// </summary>
    readonly object surfaceGate = new();
    int resizing;
    int resizeFailures;
    const int ResizeFailureLimit = 3;

    Microsoft.UI.Dispatching.DispatcherQueueTimer? release;

    // Release the large menu surface on the UI thread, outside XAML layout. A brief
    // hide, drag or heartbeat restart can reuse it without a second resize.
    public void Hidden()
    {
        if (release is null)
        {
            release = ui.CreateTimer();
            release.IsRepeating = false;
            release.Interval = TimeSpan.FromSeconds(4);
            release.Tick += (_, _) =>
            {
                if (disposed || !target.Paused || IsWindowVisible(target.Hwnd)) return;
                lock (captureGate)
                {
                    if (pool is null && target.Frames == 0 && target.Surface.SizeInt32.Width > 1)
                        ResizeSurface(1, 1);
                }
            };
        }
        release.Start();
    }

    public void Shown() => release?.Stop();

    void ClearSurface()
    {
        try { lock (surfaceGate) { using var ds = CanvasComposition.CreateDrawingSession(target.Surface); ds.Clear(Windows.UI.Color.FromArgb(0, 0, 0, 0)); } }
        catch { }
    }

    /// <summary>
    /// Resizes the surface on the window's thread. A failure (the graphics device lost, say) must not escape this
    /// callback, where it would be unhandled and end the app: it is logged, the next frame asks again, and
    /// <see cref="ResizeFailureLimit"/> failures in a row turn liquid glass off like any other broken feed.
    /// </summary>
    void ResizeSurface(int w, int h)
    {
        try
        {
            if (disposed || (target.Paused && w > 1)) return;
            using (PressTiming.Span("ui: surface resize")) lock (surfaceGate) CanvasComposition.Resize(target.Surface, new Size(w, h));
            resizeFailures = 0;
        }
        catch (Exception ex)
        {
            OpenSkydive.Win.Shell.CrashLog.Write($"glass: surface resize to {w}x{h} failed ({++resizeFailures} in a row)", ex);
            if (resizeFailures >= ResizeFailureLimit) Fail($"surface resize failed {resizeFailures} times in a row: {ex.Message}");
        }
        finally { Volatile.Write(ref resizing, 0); }
    }

    /// <summary>
    /// Held while a frame is drawn (the pool's thread) and while the capture is swapped out (the magnifier's thread).
    /// StopCapture disposing the session while this thread was inside pool.Recreate hung both for good, with the
    /// graphics device held, so the bar's UI thread hung too and the voice take's words were never shown or sent
    /// (Windows test PC heap dumps, 2026-12-29: GraphicsCaptureSession.Dispose against Direct3D11CaptureFramePool.Recreate,
    /// unchanged 9 s apart). Now the capture is taken out under this lock and disposed after it, and a frame from a
    /// pool already taken out is dropped.
    /// </summary>
    readonly object captureGate = new();

    void Draw(Direct3D11CaptureFramePool sender)
    {
        lock (captureGate)
        {
            if (!ReferenceEquals(sender, pool)) return;
            DrawFrame(sender);
        }
    }

    void DrawFrame(Direct3D11CaptureFramePool sender)
    {
        using var frame = sender.TryGetNextFrame();
        if (frame is null || FeedHeartbeat.Dropping) return;
        // A parked session (hidden window) keeps delivering what it had; nothing from before this show is drawn.
        if (Stale(frame)) return;
        if (target.Frames == 0) SummonTiming.Mark("frame-arrived");
        using var bitmap = CanvasBitmap.CreateFromDirect3D11Surface(device, frame.Surface);
        var (w, h) = (frame.ContentSize.Width, frame.ContentSize.Height);
        if (w <= 0 || h <= 0) return;
        if (target.Frames == 0 && pacing.Hold()) return; // OPENSKYDIVE_GLASS_FEED_DELAY_MS test hook
        // The window grew or shrank: the pool must match it, or frames come cropped or padded.
        if (pool is { } p && (w != (int)bitmap.SizeInPixels.Width || h != (int)bitmap.SizeInPixels.Height)) p.Recreate(device, WinDX.DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, frame.ContentSize);
        // After a drag: no frame that still shows the place before it (ResumeGate).
        if (gate.Hold(bitmap, w, h)) return;
        if (target.Frames == 0 && Blank(bitmap, w, h)) return; // a black copy is never refracted (issue #146)
        if (target.Surface.SizeInt32.Width != w || target.Surface.SizeInt32.Height != h)
        {
            // The window grew (the bar showing a card): resize the surface on the window's thread, and draw from the
            // next frame. Resized from this capture thread, it could land inside XAML's frame commit on the window's
            // thread, which then failed with D2DERR_WRONG_STATE in DCompTreeHost::PreCommitMainDevice and XAML ended
            // the app (issue #148: 8 of 10 takes that ended on the no-words card).
            if (Interlocked.Exchange(ref resizing, 1) == 0) ui.TryEnqueue(() => ResizeSurface(w, h));
            return;
        }
        // A frame taken while the heartbeat probe tints the magnifier is not drawn: it would light the bar (#149).
        if (!heartbeat.SuppressDraw)
        {
            using (PressTiming.Span("capture: draw"))
            lock (surfaceGate)
            {
                using var ds = CanvasComposition.CreateDrawingSession(target.Surface, new Rect(0, 0, w, h), 96);
                ds.DrawImage(bitmap, new Rect(0, 0, w, h), new Rect(0, 0, w, h));
            }
            using (PressTiming.Span("capture: gate readback")) gate.Remember(bitmap, w, h);
        }
        using (PressTiming.Span("capture: heartbeat readback")) heartbeat.Frame(bitmap, w, h);
        using (PressTiming.Span("capture: luma readback")) luma.Frame(bitmap, w, h);
        if (target.Frames++ != 0) return;
        var verdict = resumingFromMove ? (Ms: 0L, TooSlow: false) : pacing.FirstFrame();
        LiquidGlass.Trace($"magnifier first frame {w}x{h} after {verdict.Ms} ms");
        ui.TryEnqueue(() =>
        {
            if (disposed) return;
            if (!ReferenceEquals(sender, pool) || target.Paused) return;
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

    /// <summary>No frame within a second of a start turns liquid glass off.</summary>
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
}
