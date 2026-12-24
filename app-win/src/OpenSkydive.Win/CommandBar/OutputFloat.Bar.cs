using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>The result card and the command bar (issue #62): the card follows the bar opening or closing and keeps off the screen board, and a recalled reply restarts its countdown.</summary>
internal sealed partial class OutputFloat
{
    /// <summary>
    /// The bar opened or closed: a card placed at the bar moves under it, or back under RunBadge, so the two never overlap.
    /// A card the user dragged, or one next to where the run acted, stays.
    /// </summary>
    public void BarChanged()
    {
        if (!visible || pinned || !(AppPrefs.Shared.ResultsAtBar || lastTip is null)) return;
        var dpi = Math.Max(96u, HudWin32.GetDpiForWindow(hwnd));
        var (x, y) = OffBoard(FrameUnderBar(placedW, placedH, dpi), placedW, placedH, dpi);
        if (Math.Abs(x - placedX) <= 2 && Math.Abs(y - placedY) <= 2) return;
        placedX = x; placedY = y;
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, x, y, placedW, placedH, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    /// <summary>With writing on the screen, the card off it and off its page (BoardKeepOut.cs); otherwise as it is.</summary>
    (int X, int Y) OffBoard((int X, int Y) at, int wPx, int hPx, uint dpi)
    {
        if (model.BoardKeepOut is not { } keep) return at;
        var work = HudPlacement.WorkAreaAt(at.X + wPx / 2, at.Y + hPx / 2);
        var inset = (int)Math.Round(MarginDip * scale * dpi / 96.0);
        var to = keep.Place(at.X, at.Y, wPx, hPx, work, inset);
        // The card as it shows (without its clear margin), for the audit of live rounds (bench/board/audit.js).
        CrashLog.Write($"board: card at {to.X + inset},{to.Y + inset},{to.X + wPx - inset},{to.Y + hPx - inset} (asked {at.X},{at.Y})", null);
        return to;
    }

    /// <summary>A reply shown again (ReplyRecall): a card already up starts a fresh countdown.</summary>
    void OnRecalled() { if (visible) expiry.Arm(); }
}
