using Microsoft.Graphics.Canvas;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Keeps frames that still show where the window was before a drag off the glass when <see cref="MagnifierSource"/>
/// starts again at the new place. Skipping a fixed number of frames was not enough: after a drag ended at 150%, two
/// frames from the old place still reached the surface and the bar showed the desktop from 200 px away for 33 ms (ROG
/// run b10). Tinting the magnifier to mark its first frame from the new place showed on screen: the whole window turned
/// faintly magenta for about 67 ms (ROG run b11). So nothing on screen changes here: the last frame drawn before the drag
/// is kept as a small thumbnail, and after the drag a frame that matches it is from the old place and is not drawn. The
/// first frame that differs is from the new place. When the two places look alike (a plain wallpaper), a frame from
/// either looks the same on the bar, so after <see cref="CapFrames"/> frames and <see cref="CapMs"/> ms it is drawn.
/// </summary>
sealed class ResumeGate : IDisposable
{
    public const int Cols = 32, Rows = 8;
    /// <summary>A cell that moved this many levels in any channel means another place (the heartbeat probe moves 2).</summary>
    const int Tolerance = 6;
    const int CapFrames = 4;
    const long CapMs = 100;

    readonly CanvasRenderTarget last, probe;
    readonly object gate = new();
    bool hasLast, armed, disposed;
    byte[]? before;
    /// <summary>Set by <see cref="ArmExpect"/>: what the desktop looked like just before the show (hold frames unlike it).</summary>
    byte[]? expected;
    int held;
    long firstHeldMs;

    public ResumeGate(CanvasDevice device)
    {
        last = new CanvasRenderTarget(device, Cols, Rows, 96);
        probe = new CanvasRenderTarget(device, Cols, Rows, 96);
    }

    /// <summary>Capture thread, after a frame was drawn: its thumbnail, on the GPU only (read back only after a drag).</summary>
    public void Remember(CanvasBitmap bitmap, int w, int h)
    {
        lock (gate)
        {
            if (disposed || armed) return;
            Shrink(last, bitmap, w, h);
            hasLast = true;
        }
    }

    /// <summary>UI thread, when the capture starts again after a drag.</summary>
    public void Arm()
    {
        lock (gate) { armed = true; before = null; expected = null; held = 0; }
    }

    /// <summary>
    /// Magnifier thread, when a parked capture resumes: a thumbnail (<see cref="Cols"/> x <see cref="Rows"/>, BGRA) of the
    /// desktop under the window taken just before the magnifier showed. The magnifier can still hand over its picture
    /// from the last show for a frame or two; a frame unlike this thumbnail is that picture and is not drawn, one like it
    /// is drawn at once, so an unchanged desktop costs nothing.
    /// </summary>
    public void ArmExpect(byte[] desktop)
    {
        lock (gate) { armed = true; before = null; expected = desktop; held = 0; }
    }

    /// <summary>UI thread, when the capture stops: nothing armed survives into the next start.</summary>
    public void Reset()
    {
        lock (gate) armed = false;
    }

    /// <summary>Capture thread: true when this frame must not be drawn because it still shows the place before the drag.</summary>
    public bool Hold(CanvasBitmap bitmap, int w, int h)
    {
        lock (gate)
        {
            if (!armed || disposed) return false;
            var now = Environment.TickCount64;
            if (held == 0) firstHeldMs = now;
            if (expected is not null)
            {
                Shrink(probe, bitmap, w, h);
                var like = MeanDiff(probe.GetPixelBytes(), expected) <= ExpectTolerance;
                if (like || (held >= CapFrames && now - firstHeldMs >= CapMs))
                {
                    armed = false;
                    LiquidGlass.Trace($"resume: first current frame after {held} held ({(like ? "matches" : "cap")})");
                    return false;
                }
                held++;
                return true;
            }
            if (hasLast && before is null) before = last.GetPixelBytes();
            var differs = false;
            if (before is not null)
            {
                Shrink(probe, bitmap, w, h);
                var px = probe.GetPixelBytes(); // BGRA
                for (var i = 0; i < px.Length && !differs; i++)
                    differs = i % 4 != 3 && Math.Abs(px[i] - before[i]) > Tolerance;
            }
            if (differs || (held >= CapFrames && now - firstHeldMs >= CapMs))
            {
                armed = false;
                LiquidGlass.Trace($"drag end: first frame from the new place after {held} held ({(differs ? "differs" : "cap")})");
                return false;
            }
            held++;
            return true;
        }
    }

    /// <summary>Mean level difference of the colour channels: a GDI and a GPU thumbnail of one picture differ a little.</summary>
    const int ExpectTolerance = 12;

    static double MeanDiff(byte[] a, byte[] b)
    {
        long sum = 0; int count = 0;
        for (var i = 0; i < Math.Min(a.Length, b.Length); i++) if (i % 4 != 3) { sum += Math.Abs(a[i] - b[i]); count++; }
        return count == 0 ? 0 : (double)sum / count;
    }

    static void Shrink(CanvasRenderTarget into, CanvasBitmap bitmap, int w, int h)
    {
        using var ds = into.CreateDrawingSession();
        ds.Clear(Windows.UI.Color.FromArgb(0, 0, 0, 0));
        ds.DrawImage(bitmap, new Rect(0, 0, Cols, Rows), new Rect(0, 0, w, h), 1, CanvasImageInterpolation.HighQualityCubic);
    }

    public void Dispose()
    {
        lock (gate) { disposed = true; last.Dispose(); probe.Dispose(); }
    }
}
