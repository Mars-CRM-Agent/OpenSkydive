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
        var (x, y, w, h) = OffBoard(FrameUnderBar(placedW, placedH, dpi), placedW, placedH, dpi);
        if (Math.Abs(x - placedX) <= 2 && Math.Abs(y - placedY) <= 2 && w == placedW && h == placedH) return;
        placedX = x; placedY = y; placedW = w; placedH = h;
        HudWin32.SetWindowPos(hwnd, HudWin32.FloatLayer, x, y, w, h, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    /// <summary>
    /// With writing on the screen, the card off it and off the page's print (BoardKeepOut.cs); otherwise as it is.
    /// When no spot leaves both clear, the closed card becomes a one-line capsule and is placed again at that size
    /// (founder 2026-12-25: "放不下就缩成小胶囊"); the size it ends at comes back with the place.
    /// </summary>
    (int X, int Y, int W, int H) OffBoard((int X, int Y) at, int wPx, int hPx, uint dpi)
    {
        if (model.BoardKeepOut is not { } keep) return (at.X, at.Y, wPx, hPx);
        var work = HudPlacement.WorkAreaAt(at.X + wPx / 2, at.Y + hPx / 2);
        var inset = (int)Math.Round(MarginDip * scale * dpi / 96.0);
        var (to, clear) = keep.Place(at.X, at.Y, wPx, hPx, work, inset);
        if (!clear && !card.Small && !model.OutputOpen && !pinned)
        {
            card.Small = true;
            card.Update(model);
            (wPx, hPx) = MeasurePixelSize(dpi);
            (to, clear) = keep.Place(at.X, at.Y, wPx, hPx, work, inset);
        }
        // The card as it shows (without its clear margin), for the audit of live rounds (bench/board/audit.js).
        CrashLog.Write($"board: card at {to.X + inset},{to.Y + inset},{to.X + wPx - inset},{to.Y + hPx - inset} (asked {at.X},{at.Y}){(card.Small ? " small" : "")}{(clear ? "" : " covering")}", null);
        return (to.X, to.Y, wPx, hPx);
    }

    /// <summary>A reply shown again (ReplyRecall): a card already up starts a fresh countdown.</summary>
    void OnRecalled() { if (visible) expiry.Arm(); }
}
