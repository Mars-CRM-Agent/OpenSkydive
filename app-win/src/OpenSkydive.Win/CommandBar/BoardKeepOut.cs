namespace OpenSkydive.CommandBar;

/// <summary>
/// Where the result card may go while the screen board shows (docs/screen-board.md), the twin of BoardKeepOut.swift:
/// a card under the bar sat on the first line of the writing (review of 2026-12-23), so with writing on the screen the
/// card takes the spot of a few (where it would go, the same height at the work area's sides, its corners, its bottom
/// middle) that covers the least writing, then the least printed text of the page, then the least of the window the
/// writing belongs to. All in physical pixels.
/// Without writing nothing changes.
/// </summary>
internal sealed record BoardKeepOut(IReadOnlyList<(float L, float T, float R, float B)> Writing, (float L, float T, float R, float B)? Page,
    IReadOnlyList<(float L, float T, float R, float B)>? Print = null)
{
    /// <summary>
    /// The card's top-left: (x, y) itself when it covers nothing, else the candidate that covers least; Clear when
    /// that spot covers no writing and no print.
    /// </summary>
    public ((int X, int Y) At, bool Clear) Place(int x, int y, int w, int h, HudWin32.RECT work, int inset)
    {
        const int gap = 12;
        int[] xs = [work.Left + gap - inset, work.Right - w - gap + inset], ys = [work.Top + gap - inset, work.Bottom - h - gap + inset];
        var spots = new List<(int X, int Y)> { (x, y), (xs[0], y), (xs[1], y) };
        foreach (var sy in ys) foreach (var sx in xs) spots.Add((sx, sy));
        spots.Add(((work.Left + work.Right - w) / 2, ys[1]));
        // Writing and print the card would cover. Any writing outweighs any print: at 100 a corner of "started" under
        // the card cost less than the page the other side of the screen (Windows, 2026-12-24). A window that fills
        // the screen costs the same everywhere, so print comes before it: without it the card stayed on question 1
        // (Windows v18, 2026-12-25).
        double Blocked((int X, int Y) s)
        {
            float l = s.X + inset, t = s.Y + inset, r = s.X + w - inset, b = s.Y + h - inset;
            return Writing.Sum(q => Area(l, t, r, b, q)) * 1e6 + (Print?.Sum(q => Area(l, t, r, b, q)) ?? 0) * 1e3;
        }
        double Cost((int X, int Y) s) => Blocked(s) + (Page is { } p ? Area(s.X + inset, s.Y + inset, s.X + w - inset, s.Y + h - inset, p) : 0);
        var best = spots[0];
        var low = Cost(best);
        foreach (var s in spots.Skip(1)) { var c = Cost(s); if (c < low - 1) { best = s; low = c; } }
        return (best, Blocked(best) < 1);
    }

    static double Area(float l, float t, float r, float b, (float L, float T, float R, float B) q) =>
        Math.Max(0, Math.Min(r, q.R) - Math.Max(l, q.L)) * (double)Math.Max(0, Math.Min(b, q.B) - Math.Max(t, q.T));
}

internal sealed partial class BoardOverlay
{
    /// <summary>The board as the result card should avoid it; null when nothing is written or the board is hidden.</summary>
    public BoardKeepOut? KeepOut()
    {
        if (IsEmpty || Hidden) return null;
        var rects = new List<(float, float, float, float)>();
        foreach (var b in Drawings)
        {
            foreach (var p in b.Paths)
                rects.Add((p.Points.Min(q => q.X) - p.Width - 4, p.Points.Min(q => q.Y) - p.Width - 4 + OffsetY, p.Points.Max(q => q.X) + p.Width + 4, p.Points.Max(q => q.Y) + p.Width + 4 + OffsetY));
            foreach (var t in b.Texts)
                rects.Add((t.X - 6, t.Y - 6 + OffsetY, t.X + BoardWindow.TextWidth(t) + 6, t.Y + t.Lines.Length * t.Size * 1.3f + 6 + OffsetY));
        }
        var print = Drawings.SelectMany(b => b.Print ?? []).Select(q => (q.L - 2, q.T - 2 + OffsetY, q.R + 2, q.B + 2 + OffsetY)).ToList();
        var a = Anchor;
        return new BoardKeepOut(rects, a is null ? null : (a.X, a.Y, a.X + a.Width, a.Y + a.Height), print);
    }
}
