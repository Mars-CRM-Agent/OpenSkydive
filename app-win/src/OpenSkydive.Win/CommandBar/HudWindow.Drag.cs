using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Dragging the command bar by its capsule (issue #147). The window follows the pointer while the button is down and
/// stops, and its place is saved, when the button comes up. It used to hand the drag to Windows (WM_NCLBUTTONDOWN with
/// HTCAPTION); that move loop could start as if the button were already up, follow the pointer until the next click,
/// carry that click's drag past the lock and save the place one drag late. A locked bar starts no drag.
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
    }

    bool StartDrag()
    {
        if (AppPrefs.Shared.BarLocked || flight.IsFlying || !HudWin32.GetCursorPos(out dragFrom)) return false;
        var pos = window.AppWindow.Position;
        dragOrigin = (pos.X, pos.Y);
        return dragOn = true;
    }

    void FollowDrag()
    {
        // Screen pixels from the cursor, not the event's point: the window moves under the pointer while it follows.
        if (!dragOn || !HudWin32.GetCursorPos(out var p)) return;
        placedX = dragOrigin.X + p.X - dragFrom.X;
        placedY = dragOrigin.Y + p.Y - dragFrom.Y;
        hasPlaced = true;
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, placedX, placedY, 0, 0, HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE);
        backdrop.Follow();
    }

    void EndDrag()
    {
        if (!dragOn) return;
        FollowDrag();
        dragOn = false;
        if (placedX == dragOrigin.X && placedY == dragOrigin.Y) return;
        hasUserDragged = true;
        HudPlacement.Save(placedX, placedY);
        UpdateBackdropShapes();
        runBadge.Moved();
        outputFloat.BarChanged();
    }
}
