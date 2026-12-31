using System.Diagnostics;
using System.Runtime.InteropServices;
using Windows.Graphics.Capture;
using WinRT;

namespace OpenSkydive.CommandBar;

/// <summary>
/// A hidden bar window parks its capture session instead of ending it (<see cref="MagnifierSource.SetActive"/> with
/// <c>park</c>): starting a new Windows.Graphics.Capture session took about 55 ms of every summon (Windows test PC, 2026-12-31),
/// before the first desktop frame and so before the bar could show. The parked session's frames are dropped until the
/// next show, and frames stamped before that show (the place and time of the last one) are dropped too.
/// </summary>
sealed partial class MagnifierSource
{
    [DllImport("user32.dll")] static extern bool UpdateWindow(nint h);

    /// <summary>When this show resumed a parked session (system-relative, 100 ns ticks); frames stamped earlier are stale.</summary>
    long shownAt;

    /// <summary>Now on the clock of <c>Direct3D11CaptureFrame.SystemRelativeTime</c> (QueryPerformanceCounter, 100 ns ticks).</summary>
    static long SystemNow() => (long)(Stopwatch.GetTimestamp() * (10_000_000.0 / Stopwatch.Frequency));

    /// <summary>True for a frame the current show must not draw: the window is hidden, or it was taken before this show.</summary>
    bool Stale(Windows.Graphics.Capture.Direct3D11CaptureFrame frame) =>
        !active || frame.SystemRelativeTime.Ticks < Volatile.Read(ref shownAt);

    /// <summary>
    /// Shows the parked session again (after <see cref="Follow"/> moved and showed the magnifier): the magnifier paints at
    /// its new place now, so every frame stamped from here on shows it.
    /// </summary>
    void Resume()
    {
        // The pool still has the size of the last show (or of the hidden 1 px window when prewarmed).
        if (placed.W > 0) lock (captureGate) pool?.Recreate(device, Windows.Graphics.DirectX.DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, new Windows.Graphics.SizeInt32 { Width = placed.W, Height = placed.H });
        UpdateWindow(mag);
        Volatile.Write(ref shownAt, SystemNow());
        LiquidGlass.Trace("magnifier capture resumed");
    }

    /// <summary>The capture item for the magnifier window, made once (an out-of-process call).</summary>
    GraphicsCaptureItem CaptureItem()
    {
        if (captureItem is not null) return captureItem;
        var factory = ActivationFactory.Get("Windows.Graphics.Capture.GraphicsCaptureItem");
        var interop = (IGraphicsCaptureItemInterop)Marshal.GetObjectForIUnknown(factory.ThisPtr);
        var itemPtr = interop.CreateForWindow(host, new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760"));
        captureItem = GraphicsCaptureItem.FromAbi(itemPtr);
        Marshal.Release(itemPtr);
        return captureItem;
    }

    /// <summary>
    /// Starts the session parked while the bar is still hidden (app start), so even the first summon only resumes it.
    /// Windows makes a capture item only for a shown window, so the magnifier window (click-through, 1/255 opaque, so
    /// nothing shows) is shown at 1 px for the call and hidden again. On any failure the first show starts the session
    /// itself, as before.
    /// </summary>
    void Prewarm()
    {
        if (disposed || active || session is not null) return;
        try
        {
            SetWindowPos(host, target.Hwnd, 0, 0, 1, 1, 0x0010 | 0x0040); // SWP_NOACTIVATE | SWP_SHOWWINDOW
            StartCapture();
            LiquidGlass.Trace("magnifier capture prewarmed (parked)");
        }
        catch (Exception ex) { StopCapture(); LiquidGlass.Trace($"magnifier prewarm skipped: {ex.Message}"); }
        finally { if (!active) ShowWindow(host, 0); }
    }

    /// <summary>
    /// Sizes the drawing surface to the magnifier as soon as the window is placed, on the window's thread, so the first
    /// frame of a show is drawn instead of only asking for the resize (a frame of the wrong size is not drawn).
    /// </summary>
    void Presize(int w, int h)
    {
        var s = target.Surface.SizeInt32;
        if (s.Width == w && s.Height == h) return;
        if (Interlocked.Exchange(ref resizing, 1) == 0) ui.TryEnqueue(() => ResizeSurface(w, h));
    }
}
