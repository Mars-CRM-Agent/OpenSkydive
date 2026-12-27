using OpenSkydive.Win.Shell;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The result card's window follows a drag on the card (OutputCard.Drag.cs) and stays where it is dropped. With liquid
/// glass the window moves itself from the press (GlassDrag, issue #161), as the command bar does, so the desktop copy
/// never trails it; the end arrives through HudBackdrop.DragEnded (SaveDraggedPosition).
/// </summary>
internal sealed partial class OutputFloat
{
    HudWin32.POINT dragFrom;
    (int X, int Y) dragStart;
    bool dragOn;

    /// <summary>
    /// Off unless <c>OPENSKYDIVE_CARD_ARM=1</c>: arming shows the drag look while a press travels its first few DIP,
    /// so a click that wobbles a little shows it too; the default waits for the founder's call on that look.
    /// </summary>
    static readonly bool ArmOn = Environment.GetEnvironmentVariable("OPENSKYDIVE_CARD_ARM") == "1";

    void ArmDrag(bool on) { if (ArmOn) backdrop.ArmGlassDrag(on); }

    bool StartDrag(Point press)
    {
        if (backdrop.BeginGlassDrag(press, scaleHost.XamlRoot?.RasterizationScale ?? 1)) { pinned = true; return false; }
        if (!HudWin32.GetCursorPos(out dragFrom)) return false;
        var pos = window.AppWindow.Position;
        dragStart = (pos.X, pos.Y);
        placedX = pos.X;
        placedY = pos.Y;
        pinned = true;
        return dragOn = true;
    }

    /// <summary>Screen pixels from the cursor, not the event's point: the window moves under the pointer while it follows.</summary>
    void FollowDrag(bool ended)
    {
        if (!dragOn || !HudWin32.GetCursorPos(out var p)) return;
        placedX = dragStart.X + p.X - dragFrom.X;
        placedY = dragStart.Y + p.Y - dragFrom.Y;
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, placedX, placedY, 0, 0, HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE);
        backdrop.Follow();
        if (ended) dragOn = false;
    }
}
