using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar's place: moving it on request, resetting it and locking it (issue #147). A drag is the other way to
/// move it (HudWindow.Drag.cs). Settings and the agents' place_bar tool change the same two values: AppPrefs.BarLocked and
/// the corner HudPlacement keeps. macOS: HUDController+Place.swift.
/// </summary>
public sealed partial class HudWindow
{
    void WatchPlace()
    {
        HudPlacement.Move = Place;
        AppPrefs.Shared.Changed += () => window.DispatcherQueue.TryEnqueue(PinWhenLocked);
        PinWhenLocked();
    }

    /// <summary>A locked bar that was never moved is kept where it is now, instead of opening on whichever screen the pointer is on.</summary>
    void PinWhenLocked()
    {
        if (!AppPrefs.Shared.BarLocked || HudPlacement.LoadSaved() is not null) return;
        var (x, y, _, _) = BarFramePx();
        HudPlacement.Save(x, y);
    }

    /// <summary>Moves the bar on the monitor it is on, also while it is locked or put away (its mark and result card follow).</summary>
    public void Place(BarMove move)
    {
        var (fromX, fromY, fromW, _) = BarFramePx();
        var dpi = HudWin32.MonitorDpiAt(fromX + fromW / 2, fromY);
        var (w, h) = PixelSize(dpi, expanded: false);
        var (x, y) = move.Corner(fromX, fromY, w, h, HudPlacement.Work(fromX + fromW / 2, fromY), dpi / 96.0);
        var forget = move == BarMove.Default && !AppPrefs.Shared.BarLocked;
        if (forget) HudPlacement.Forget(); else HudPlacement.Save(x, y);
        (placedX, placedY, placedW) = (x, y, w);
        hasPlaced = true;
        hasUserDragged = !forget;
        if (visible && !flight.IsFlying)
        {
            var (wPx, hPx) = PixelSize(dpi, Model.Expanded);
            ApplyHostFrame(wPx, hPx, dpi);
            UpdateBackdropShapes();
        }
        runBadge.Moved();
        outputFloat.BarChanged();
    }

    /// <summary>After a new width (a new scale), the bar at the edge of its screen stays whole.</summary>
    void FitBarToScreen(int newWidth)
    {
        var (x, y) = (placedX, placedY);
        var dpi = Math.Max(96u, HudWin32.GetDpiForWindow(hwnd));
        var (w, h) = PixelSize(dpi, expanded: false);
        (placedX, placedY) = BarMove.Clamped(placedX, placedY, w, h, HudPlacement.Work(placedX + w / 2, placedY));
        // Start the expansion where the compact bar was, even when the wider window has to move inward.
        if (newWidth > placedW)
            view.OffsetToolbarStart((x - placedX) / (scale * dpi / 96), (y - placedY) / (scale * dpi / 96));
    }
}
