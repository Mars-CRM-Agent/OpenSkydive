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

    [DllImport("user32.dll")] static extern nint GetDC(nint h);
    [DllImport("user32.dll")] static extern int ReleaseDC(nint h, nint dc);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleBitmap(nint dc, int w, int h);
    [DllImport("gdi32.dll")] static extern nint SelectObject(nint dc, nint obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint obj);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(nint dc);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(nint dc, int mode);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(nint dst, int x, int y, int w, int h, nint src, int sx, int sy, int sw, int sh, uint rop);
    [DllImport("gdi32.dll")] static extern int GetDIBits(nint dc, nint bmp, uint start, uint lines, byte[] bits, ref BITMAPINFOHEADER info, uint usage);
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER { public int Size, Width, Height; public short Planes, BitCount; public int Compression, SizeImage, XPels, YPels, ClrUsed, ClrImportant; }

    /// <summary>
    /// Takes a <see cref="ResumeGate.Cols"/> x <see cref="ResumeGate.Rows"/> thumbnail of the screen under the bar window
    /// while it still shows nothing (its region stays empty until the first frame) and the magnifier is hidden, for
    /// <see cref="ResumeGate.ArmExpect"/>. Always true, so it reads as part of the resume test it sits in.
    /// </summary>
    bool Preshow(bool thumbnail)
    {
        Volatile.Write(ref shownAt, long.MaxValue); // nothing is drawn before the thumbnail is there to check it against
        if (!thumbnail) return true; // the bar is on screen already (the end of a flight): Resume opens it
        byte[]? desktop = null;
        var p = new POINT();
        if (!ClientToScreen(target.Hwnd, ref p) || !GetClientRect(target.Hwnd, out var rc) || rc.R <= 0 || rc.B <= 0) return true; // Follow draws nothing then either
        nint screen = GetDC(0), mem = CreateCompatibleDC(screen), bmp = CreateCompatibleBitmap(screen, ResumeGate.Cols, ResumeGate.Rows);
        try
        {
            var old = SelectObject(mem, bmp);
            SetStretchBltMode(mem, 4); // HALFTONE
            StretchBlt(mem, 0, 0, ResumeGate.Cols, ResumeGate.Rows, screen, p.X, p.Y, rc.R, rc.B, 0x00CC0020); // SRCCOPY
            SelectObject(mem, old);
            var info = new BITMAPINFOHEADER { Size = 40, Width = ResumeGate.Cols, Height = -ResumeGate.Rows, Planes = 1, BitCount = 32 };
            var bits = new byte[ResumeGate.Cols * ResumeGate.Rows * 4];
            if (GetDIBits(mem, bmp, 0, ResumeGate.Rows, bits, ref info, 0) == ResumeGate.Rows) desktop = bits;
        }
        finally { DeleteObject(bmp); DeleteDC(mem); ReleaseDC(0, screen); }
        if (desktop is not null) gate.ArmExpect(desktop);
        // With the gate armed, frames count from here: one that matches the desktop shows the bar at once, without
        // waiting for the rest of the resume. Without a thumbnail Resume opens it, after the magnifier has repainted.
        if (desktop is not null) Volatile.Write(ref shownAt, SystemNow());
        return true;
    }

    /// <summary>When this show began to resume a parked session (system-relative, 100 ns ticks); frames stamped earlier are stale.</summary>
    long shownAt;
    (int W, int H) resumedSize;
    bool starting;

    /// <summary>Now on the clock of <c>Direct3D11CaptureFrame.SystemRelativeTime</c> (QueryPerformanceCounter, 100 ns ticks).</summary>
    static long SystemNow() => (long)(Stopwatch.GetTimestamp() * (10_000_000.0 / Stopwatch.Frequency));

    /// <summary>True for a frame the current show must not draw: the window is hidden, or it was taken before this show.</summary>
    bool Stale(Windows.Graphics.Capture.Direct3D11CaptureFrame frame) =>
        !active || frame.SystemRelativeTime.Ticks < Volatile.Read(ref shownAt);

    /// <summary>
    /// Finishes showing the parked session again (after <see cref="Follow"/> moved and showed the magnifier): the
    /// magnifier paints at its new place now. Frames are already accepted, each checked by <see cref="Preshow"/>'s gate.
    /// </summary>
    void Resume()
    {
        // The pool still has the size of the last show (or of the hidden 1 px window when prewarmed). Not recreated for the
        // same size, which would throw away the frames already on their way; one grown since is matched in DrawFrame.
        var size = (placed.W, placed.H);
        if (placed.W > 0 && size != resumedSize) lock (captureGate) pool?.Recreate(device, Windows.Graphics.DirectX.DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, new Windows.Graphics.SizeInt32 { Width = placed.W, Height = placed.H });
        resumedSize = size;
        UpdateWindow(mag);
        if (Volatile.Read(ref shownAt) == long.MaxValue) Volatile.Write(ref shownAt, SystemNow());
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
