using System.Diagnostics;
using Microsoft.UI.Dispatching;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.CommandBar;

internal sealed partial class RunBadge
{
    (int X, int Y, int W, int H, double Px) frame;
    ScreenPoint? lastTarget;
    DispatcherQueueTimer? slideTimer;
    int slideStartY;
    long slideStart;

    // Give the target and its pointer room. Stay there for the rest of the run, without moving the saved bar.
    public void Dodge(ScreenPoint target)
    {
        if (!visible || frame.H <= 0) return;
        lastTarget = target;
        var (x, y, w, h, px) = frame;
        var display = px / scale;
        var cx = x + w * .5;
        var half = Math.Max(MarkSize, capsuleHost.ActualWidth) * px * .5;
        if (target.X < cx - half - 108 * display || target.X > cx + half + 12 * display ||
            target.Y < y - 48 * display || target.Y > y + h + 8 * display) return;

        var work = HudPlacement.Work((int)cx, y);
        var above = (int)Math.Floor(target.Y - h - 26 * display);
        var below = (int)Math.Ceiling(target.Y + 58 * display);
        var dest = above >= work.Top ? above : Math.Min(below, work.Bottom - h);
        if (dest == y || dest < work.Top) return;
        frame.Y = dest;

        slideTimer?.Stop();
        slideStartY = window.AppWindow.Position.Y;
        if (!SkydiveMotion.Enabled) { SlideTo(dest); return; }
        slideStart = Stopwatch.GetTimestamp();
        if (slideTimer is null)
        {
            slideTimer = window.DispatcherQueue.CreateTimer();
            slideTimer.Interval = TimeSpan.FromMilliseconds(16);
            slideTimer.Tick += (_, _) =>
            {
                if (!visible) { slideTimer.Stop(); return; }
                var t = Math.Min(1, Stopwatch.GetElapsedTime(slideStart).TotalMilliseconds / 165);
                var remaining = (1 - t) * (1 - t) * (1 - t);
                SlideTo(frame.Y + (int)Math.Round((slideStartY - frame.Y) * remaining));
                if (t >= 1) slideTimer.Stop();
            };
        }
        slideTimer.Start();
    }

    void SlideTo(int y) => HudWin32.SetWindowPos(hwnd, 0, frame.X, y, 0, 0,
        HudWin32.SWP_NOSIZE | HudWin32.SWP_NOZORDER | HudWin32.SWP_NOACTIVATE);
}
