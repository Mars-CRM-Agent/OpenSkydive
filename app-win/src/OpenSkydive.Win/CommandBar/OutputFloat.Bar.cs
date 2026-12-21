using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>The result card and the command bar (issue #62): the card follows the bar opening or closing, and a recalled reply restarts its countdown.</summary>
internal sealed partial class OutputFloat
{
    /// <summary>
    /// The bar opened or closed: a card placed at the bar moves under it, or back under RunBadge, so the two never overlap.
    /// A card the user dragged, or one next to where the run acted, stays.
    /// </summary>
    public void BarChanged()
    {
        if (!visible || pinned || !(AppPrefs.Shared.ResultsAtBar || lastTip is null)) return;
        var (x, y) = FrameUnderBar(placedW, placedH, Math.Max(96u, HudWin32.GetDpiForWindow(hwnd)));
        if (Math.Abs(x - placedX) <= 2 && Math.Abs(y - placedY) <= 2) return;
        placedX = x; placedY = y;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, placedW, placedH, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    /// <summary>A reply shown again (ReplyRecall): a card already up starts a fresh countdown.</summary>
    void OnRecalled() { if (visible) expiry.Arm(); }
}
