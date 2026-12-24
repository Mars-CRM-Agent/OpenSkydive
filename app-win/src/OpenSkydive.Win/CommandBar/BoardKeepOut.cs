namespace OpenSkydive.CommandBar;

/// <summary>
/// Where the result card may go while the screen board shows (docs/screen-board.md), the twin of BoardKeepOut.swift:
/// a card under the bar sat on the first line of the writing (review of 2026-12-23), so with writing on the screen the
/// card takes the spot of a few (where it would go, the same height at the work area's sides, its corners, its bottom
/// middle) that covers the least writing, then the least of the page the writing belongs to. All in physical pixels.
/// Without writing nothing changes.
/// </summary>
internal sealed record BoardKeepOut(IReadOnlyList<(float L, float T, float R, float B)> Writing, (float L, float T, float R, float B)? Page)
{
    /// <summary>The card's top-left: (x, y) itself when it covers nothing, else the candidate that covers least.</summary>
    public (int X, int Y) Place(int x, int y, int w, int h, HudWin32.RECT work, int inset)
    {
        const int gap = 12;
        int[] xs = [work.Left + gap - inset, work.Right - w - gap + inset], ys = [work.Top + gap - inset, work.Bottom - h - gap + inset];
        var spots = new List<(int X, int Y)> { (x, y), (xs[0], y), (xs[1], y) };
        foreach (var sy in ys) foreach (var sx in xs) spots.Add((sx, sy));
        spots.Add(((work.Left + work.Right - w) / 2, ys[1]));
        double Cost((int X, int Y) s)
        {
            float l = s.X + inset, t = s.Y + inset, r = s.X + w - inset, b = s.Y + h - inset;
            double ink = Writing.Sum(q => Area(l, t, r, b, q));
            // Any writing covered outweighs any page covered: at 100 a corner of "started" under the card cost less
            // than the page the other side of the screen (Windows, 2026-12-24).
            return ink * 1e6 + (Page is { } p ? Area(l, t, r, b, p) : 0);
        }
        var best = spots[0];
        var low = Cost(best);
        foreach (var s in spots.Skip(1)) { var c = Cost(s); if (c < low - 1) { best = s; low = c; } }
        return best;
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
        var a = Anchor;
        return new BoardKeepOut(rects, a is null ? null : (a.X, a.Y, a.X + a.Width, a.Y + a.Height));
    }
}
