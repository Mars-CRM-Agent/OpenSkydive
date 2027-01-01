using System.Diagnostics;
using Microsoft.UI.Dispatching;
using OpenSkydive.CommandBar;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.Companion;

internal sealed partial class AgentCursorWindow
{
    // Track the tip in physical pixels even when a different monitor's bitmap arrives mid-flight.
    ScreenPoint? position, target;
    ScreenPoint start, bend;
    long glideStart;
    double durationMs;

    internal const float FlightInset = 18;
    bool departing, flightImage;
    Bitmap? landing;
    ScreenPoint? followUp;

    internal void Depart(ScreenPoint tip, ScreenPoint first, Bitmap glyph)
    {
        position = tip;
        target = first;
        departing = flightImage = true;
        Present(glyph);
        if (!visible) { departing = false; position = first; }
    }

    // Keep the very first destination even when the same agent reports another step mid-flight.
    void Arrive(ScreenPoint end)
    {
        MoveTip(end);
        if (!departing) return;
        departing = false;
        if (landing is { } image) { landing = null; Ready(image); }
        if (followUp is { } next && next != end)
        {
            target = next;
            StartGlide(false);
        }
        followUp = null;
    }

    HudWin32.POINT WindowPosition(ScreenPoint tip, uint dpi)
    {
        var scale = dpi / 96.0;
        return new HudWin32.POINT
        {
            X = (int)Math.Round(tip.X - (flightImage ? FlightInset : AgentCursorRenderer.TipDipX) * scale),
            Y = (int)Math.Round(tip.Y - (flightImage ? FlightInset : AgentCursorRenderer.TipDipY) * scale),
        };
    }

    void StartGlide(bool launch)
    {
        // A topmost window activated since the last step (Task Manager, the result card) would cover the pointer.
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, 0, 0, 0, 0,
            HudWin32.SWP_NOMOVE | HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE);
        start = position!.Value;
        var end = target!.Value;
        var dx = end.X - start.X;
        var dy = end.Y - start.Y;
        var distance = Math.Sqrt(dx * dx + dy * dy);
        var scale = Math.Max(1, bitmapDpi / 96.0);
        if (distance < 2 * scale || !SkydiveMotion.Enabled)
        {
            glideTimer?.Stop();
            Arrive(end);
            return;
        }

        durationMs = launch ? 360 : Math.Clamp(184 + .34 * distance / scale, 215, 435);
        // Bend away from the status pill. Bound the arc above the work area and at short distances.
        var height = Math.Min(distance * (launch ? .20 : .15), 68 * scale);
        var sign = dx >= 0 ? 1 : -1;
        var lift = Math.Abs(dx) / distance * height;
        var work = HudPlacement.Work((int)start.X, (int)start.Y);
        bend = new ScreenPoint(sign * dy / distance * height, -Math.Min(lift, Math.Max(0, (Math.Min(start.Y, end.Y) - work.Top) / 2)));
        glideStart = Stopwatch.GetTimestamp();
        if (glideTimer is null)
        {
            glideTimer = dispatcher.CreateTimer();
            glideTimer.Interval = TimeSpan.FromMilliseconds(16);
            glideTimer.Tick += Glide;
        }
        if (!glideTimer.IsRunning) glideTimer.Start();
    }

    void Glide(DispatcherQueueTimer sender, object args)
    {
        if (hwnd == 0 || target is not { } end) { sender.Stop(); return; }
        var t = Stopwatch.GetElapsedTime(glideStart).TotalMilliseconds / durationMs;
        if (t >= 1)
        {
            sender.Stop();
            Arrive(end);
            return;
        }
        // A quick departure, then ease into the exact target without overshooting a small control.
        var e = 1 - (1 - t) * (1 - t) * (1 + .85 * t);
        var arc = 4 * e * (1 - e);
        MoveTip(new ScreenPoint(start.X + (end.X - start.X) * e + bend.X * arc,
            start.Y + (end.Y - start.Y) * e + bend.Y * arc));
    }

    void MoveTip(ScreenPoint next)
    {
        var before = WindowPosition(position!.Value, bitmapDpi);
        position = next;
        var at = WindowPosition(next, bitmapDpi);
        if (at.X == before.X && at.Y == before.Y) return;
        HudWin32.SetWindowPos(hwnd, 0, at.X, at.Y, 0, 0,
            HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE | HudWin32.SWP_NOZORDER);
    }
}
