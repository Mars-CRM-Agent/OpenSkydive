using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Dragging the command bar by its capsule (issue #147). The window follows the pointer while the button is down and
/// stops, and its place is saved, when the button comes up. It used to hand the drag to Windows (WM_NCLBUTTONDOWN with
/// HTCAPTION); that move loop could start as if the button were already up, follow the pointer until the next click,
/// carry that click's drag past the lock and save the place one drag late. A locked bar starts no drag. Under liquid
/// glass the window moves itself from the press (<see cref="GlassDrag"/>, issue #161), so the desktop copy never
/// trails it, and its end settles the place here.
/// </summary>
public sealed partial class HudWindow
{
    HudWin32.POINT dragFrom;
    (int X, int Y) dragOrigin;
    bool dragOn;

    void WatchDrag()
    {
        view.BarDragStarting = StartDrag;
        view.BarDragMoved += FollowDrag;
        view.BarDragEnded += EndDrag;
        backdrop.DragEnded += GlassDragEnded;
    }

    bool StartDrag(Windows.Foundation.Point press)
    {
        if (AppPrefs.Shared.BarLocked || flight.IsFlying) return false;
        var pos = window.AppWindow.Position;
        dragOrigin = (pos.X, pos.Y);
        var scale = scaleHost.XamlRoot?.RasterizationScale ?? 1;
        if (backdrop.BeginGlassDrag(press, scale)) return false;
        if (!HudWin32.GetCursorPos(out var now)) return false;
        dragFrom = PressOnScreen(press, scale, now);
        return dragOn = true;
    }

    /// <summary>
    /// Where the press happened, on screen. WinUI raises the press late, after a flick has already moved on, and a drag
    /// measured from the cursor then fell short by that first step (ROG run b15, 150% with liquid glass off: -240,48 of
    /// -300,60). A point outside the window is not the press's, so the cursor is the better start then.
    /// </summary>
    HudWin32.POINT PressOnScreen(Windows.Foundation.Point press, double scale, HudWin32.POINT now)
    {
        var p = default(HudWin32.POINT);
        if (!HudWin32.ClientToScreen(hwnd, ref p)) return now;
        p.X += (int)Math.Round(press.X * scale);
        p.Y += (int)Math.Round(press.Y * scale);
        var size = window.AppWindow.Size;
        var inside = p.X >= dragOrigin.X && p.X < dragOrigin.X + size.Width && p.Y >= dragOrigin.Y && p.Y < dragOrigin.Y + size.Height;
        return inside ? p : now;
    }

    void GlassDragEnded()
    {
        var pos = window.AppWindow.Position;
        (placedX, placedY, hasPlaced) = (pos.X + hostInset, pos.Y, true);
        Settle();
    }

    void FollowDrag()
    {
        // Screen pixels from the cursor, not the event's point: the window moves under the pointer while it follows.
        if (!dragOn || !HudWin32.GetCursorPos(out var p)) return;
        placedX = dragOrigin.X + hostInset + p.X - dragFrom.X;
        placedY = dragOrigin.Y + p.Y - dragFrom.Y;
        hasPlaced = true;
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, placedX - hostInset, placedY, 0, 0, HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE);
        backdrop.Follow();
    }

    void EndDrag()
    {
        if (!dragOn) return;
        FollowDrag();
        dragOn = false;
        Settle();
    }

    void Settle()
    {
        if (placedX - hostInset == dragOrigin.X && placedY == dragOrigin.Y) return;
        hasUserDragged = true;
        HudPlacement.Save(placedX, placedY);
        UpdateBackdropShapes();
        runBadge.Moved();
        outputFloat.BarChanged();
    }
}
