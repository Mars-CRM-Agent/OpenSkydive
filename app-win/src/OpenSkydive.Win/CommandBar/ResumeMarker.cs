using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Tells the frames a restarted <see cref="MagnifierSource"/> drew at the window's new place from frames that still show
/// where the window was before a drag. Skipping a fixed number of frames was not enough: after a drag ended at 150%, two
/// frames from the old place still reached the surface and the bar showed the desktop from 200 px away for 33 ms (ROG
/// run b10). Once the magnifier points at the new place, the marker tints its whole output one flat colour
/// (<see cref="Arm"/>). A frame in that colour was drawn after the move, so the tint is taken off again, and the first
/// frame without it is the first one drawn: every frame before the marked one is dropped, however many there are.
/// </summary>
sealed class ResumeMarker : IDisposable
{
    [StructLayout(LayoutKind.Sequential)] struct ColorEffect { [MarshalAs(UnmanagedType.ByValArray, SizeConst = 25)] public float[] M; }
    [DllImport("Magnification.dll")] static extern bool MagSetColorEffect(nint hwnd, ref ColorEffect effect);
    [DllImport("user32.dll")] static extern bool InvalidateRect(nint h, nint rect, bool erase);

    const int Side = 8;
    const int Idle = 0, Armed = 1, Seen = 2;

    readonly nint mag;
    readonly CanvasRenderTarget small;
    readonly object gate = new();
    int state;
    bool disposed;

    public ResumeMarker(nint mag, CanvasDevice device)
    {
        this.mag = mag;
        small = new CanvasRenderTarget(device, Side, Side, 96);
    }

    /// <summary>
    /// UI thread, after the magnifier's source moved to the window's new place: tints its output magenta. False when
    /// the magnifier refuses the colour effect; the caller then falls back to skipping a frame.
    /// </summary>
    public bool Arm()
    {
        if (!SetTint(true)) return false;
        Volatile.Write(ref state, Armed);
        InvalidateRect(mag, 0, false);
        return true;
    }

    /// <summary>
    /// Capture thread: true when this frame must not be drawn (from before the move, or still tinted). The first tinted
    /// frame asks for the tint to come off through <paramref name="clearOnWindowThread"/>.
    /// </summary>
    public bool Hold(CanvasBitmap bitmap, int w, int h, Action clearOnWindowThread)
    {
        var s = Volatile.Read(ref state);
        if (s == Idle) return false;
        var tinted = Tinted(bitmap, w, h);
        if (s == Armed)
        {
            if (tinted && Interlocked.CompareExchange(ref state, Seen, Armed) == Armed) clearOnWindowThread();
            return true;
        }
        if (tinted) return true;
        Interlocked.CompareExchange(ref state, Idle, Seen);
        return false;
    }

    /// <summary>UI thread: takes the tint off and asks the magnifier to draw again.</summary>
    public void Clear()
    {
        if (SetTint(false)) InvalidateRect(mag, 0, false);
    }

    /// <summary>UI thread, when the capture stops: no marker survives into the next start.</summary>
    public void Reset()
    {
        if (Interlocked.Exchange(ref state, Idle) != Idle) SetTint(false);
    }

    bool SetTint(bool on)
    {
        var m = new float[25];
        if (on) { m[18] = m[24] = 1; m[20] = m[22] = 1; } // RGB to 0, then R and B to full: magenta, alpha kept
        else for (var i = 0; i < 5; i++) m[i * 6] = 1;
        var effect = new ColorEffect { M = m };
        return MagSetColorEffect(mag, ref effect);
    }

    bool Tinted(CanvasBitmap bitmap, int w, int h)
    {
        lock (gate)
        {
            if (disposed) return false;
            using (var ds = small.CreateDrawingSession())
                ds.DrawImage(bitmap, new Rect(0, 0, Side, Side), new Rect(0, 0, w, h), 1, CanvasImageInterpolation.Linear);
            var px = small.GetPixelBytes(); // BGRA
            for (var i = 0; i < px.Length; i += 4)
                if (px[i] < 240 || px[i + 1] > 15 || px[i + 2] < 240) return false;
            return true;
        }
    }

    public void Dispose()
    {
        lock (gate) { disposed = true; small.Dispose(); }
    }
}
