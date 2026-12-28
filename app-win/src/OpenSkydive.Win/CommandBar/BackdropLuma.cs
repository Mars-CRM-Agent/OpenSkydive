using Microsoft.Graphics.Canvas;
using Microsoft.UI.Dispatching;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// How bright the desktop is behind one glass window, for <see cref="GlassLegibility"/>: every
/// <see cref="IntervalMs"/> a desktop-copy frame is shrunk to <see cref="Cols"/> x <see cref="Rows"/> cells (about the
/// glass's own blur radius each) and the brightest cell's luminance is reported as a grey level 0-255. The brightest
/// cell, not the mean, because one white strip under a label is enough to wash it out.
/// </summary>
sealed class BackdropLuma : IDisposable
{
    const int Cols = 32, Rows = 8, IntervalMs = 250;
    /// <summary>A report after a longer pause than this (a new show, a still desktop) sets the tint at once instead of easing.</summary>
    const int GapMs = 600;

    readonly CanvasRenderTarget small;
    readonly DispatcherQueue queue;
    readonly nint hwnd;
    long lastMs = long.MinValue / 2;
    bool disposed;

    public BackdropLuma(CanvasDevice device, DispatcherQueue queue, nint hwnd)
    {
        this.queue = queue;
        this.hwnd = hwnd;
        small = new CanvasRenderTarget(device, Cols, Rows, 96);
    }

    /// <summary>A frame was drawn (capture thread).</summary>
    public void Frame(CanvasBitmap bitmap, int w, int h)
    {
        var now = Environment.TickCount64;
        if (now - lastMs < IntervalMs) return;
        var jump = now - lastMs > GapMs;
        lastMs = now;
        byte[] pixels;
        lock (small)
        {
            if (disposed) return;
            using (var ds = small.CreateDrawingSession())
            {
                ds.Clear(Windows.UI.Color.FromArgb(0, 0, 0, 0));
                ds.DrawImage(bitmap, new Rect(0, 0, Cols, Rows), new Rect(0, 0, w, h), 1, CanvasImageInterpolation.HighQualityCubic);
            }
            pixels = small.GetPixelBytes();
        }
        var grey = Brightest(pixels);
        queue.TryEnqueue(() => { if (disposed) return; using (PressTiming.Span("ui: legibility")) GlassLegibility.Backdrop(hwnd, grey, jump); });
    }

    /// <summary>The brightest pixel of a BGRA buffer, as the sRGB grey level with the same luminance.</summary>
    public static double Brightest(ReadOnlySpan<byte> bgra)
    {
        double max = 0;
        for (var i = 0; i + 3 < bgra.Length; i += 4)
            max = Math.Max(max, Grey(bgra[i + 2], bgra[i + 1], bgra[i]));
        return max;
    }

    /// <summary>The sRGB grey level (0-255) with the relative luminance of this colour (WCAG 2 weights).</summary>
    public static double Grey(byte r, byte g, byte b)
    {
        var y = 0.2126 * Linear(r) + 0.7152 * Linear(g) + 0.0722 * Linear(b);
        var s = y <= 0.0031308 ? 12.92 * y : 1.055 * Math.Pow(y, 1 / 2.4) - 0.055;
        return 255 * s;
    }

    static double Linear(byte c)
    {
        var s = c / 255.0;
        return s <= 0.04045 ? s / 12.92 : Math.Pow((s + 0.055) / 1.055, 2.4);
    }

    public void Dispose()
    {
        lock (small)
        {
            if (disposed) return;
            disposed = true;
            small.Dispose();
        }
    }
}
