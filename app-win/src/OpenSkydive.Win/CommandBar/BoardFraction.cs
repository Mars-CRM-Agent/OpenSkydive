using System.Text.Json;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Text;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>A piece of a board text line: plain text, or a fraction drawn stacked (Num over a bar over Den).</summary>
public sealed record BoardPiece(string? Text, string? Num = null, string? Den = null)
{
    public bool IsFraction => Text is null;
}

/// <summary>
/// Lines with stacked fractions (src/point/textbox.js): the service sends `fracs` beside `lines`, per line null or
/// its pieces. A fraction line is 2.5 letters tall, a plain one 1.3; the sizes here match the service's.
/// </summary>
public static class BoardLines
{
    public const float Height = 1.3f, FractionHeight = 2.5f, FractionScale = 0.85f;

    public static BoardPiece[]?[]? Parse(JsonElement t, int lines)
    {
        if (!t.TryGetProperty("fracs", out var fs) || fs.ValueKind != JsonValueKind.Array) return null;
        var all = fs.EnumerateArray().ToArray();
        return Enumerable.Range(0, lines).Select(i => i < all.Length && all[i].ValueKind == JsonValueKind.Array
            ? all[i].EnumerateArray().Select(p => p.ValueKind == JsonValueKind.String ? new BoardPiece(p.GetString() ?? "")
                : new BoardPiece(null, p.TryGetProperty("n", out var n) ? n.GetString() ?? "" : "", p.TryGetProperty("d", out var d) ? d.GetString() ?? "" : "")).ToArray()
            : null).ToArray();
    }

    static BoardPiece[]? Pieces(BoardText t, int i) => t.Fracs is { } f && i < f.Length ? f[i] : null;
    public static float LineHeight(BoardText t, int i) => t.Size * (Pieces(t, i) is null ? Height : FractionHeight);
    public static float LineTop(BoardText t, int i) { var y = 0f; for (var k = 0; k < i; k++) y += LineHeight(t, k); return y; }
    public static float TotalHeight(BoardText t) => LineTop(t, t.Lines.Length);

    // Letters a full em wide for CJK, about 0.58 em otherwise: the service's own estimate (textbox.js textWidth).
    static float Est(string s, float size) => s.Sum(ch => ch >= 0x2E80 && ch <= 0x9FFF || ch >= 0xFF00 && ch <= 0xFFEF ? size : size * 0.58f);
    public static float Width(BoardText t) => t.Lines.Length == 0 ? 0 : Enumerable.Range(0, t.Lines.Length).Max(i => Pieces(t, i) is { } ps
        ? ps.Sum(p => p.IsFraction ? Math.Max(Est(p.Num!, t.Size * FractionScale), Est(p.Den!, t.Size * FractionScale)) + t.Size * 0.3f : Est(p.Text!, t.Size))
        : Est(t.Lines[i], t.Size));

    /// <summary>Draws line i at its block's top-left (x, y): pieces in a row, a fraction's parts centred over its bar.</summary>
    public static void Draw(CanvasDrawingSession ds, BoardText t, int i, float x, float y, Color halo, CanvasTextFormat fmt)
    {
        var top = y + LineTop(t, i);
        void Text(string s, float px, float py, CanvasTextFormat f)
        {
            foreach (var (dx, dy) in new[] { (-1f, 0f), (1f, 0f), (0f, -1f), (0f, 1f) }) ds.DrawText(s, px + dx, py + dy, halo, f);
            ds.DrawText(s, px, py, t.Color, f);
        }
        if (Pieces(t, i) is not { } pieces) { Text(t.Lines[i], x, top, fmt); return; }
        using var small = new CanvasTextFormat { FontFamily = fmt.FontFamily, FontSize = t.Size * FractionScale, FontWeight = fmt.FontWeight, WordWrapping = CanvasWordWrapping.NoWrap };
        float Measure(string s, CanvasTextFormat f) { using var l = new CanvasTextLayout(ds, s, f, float.MaxValue, float.MaxValue); return (float)l.LayoutBounds.Width; }
        float Tall(CanvasTextFormat f) { using var l = new CanvasTextLayout(ds, "8", f, float.MaxValue, float.MaxValue); return (float)l.LayoutBounds.Height; }
        var bar = top + t.Size * 1.2f;
        foreach (var p in pieces)
        {
            if (!p.IsFraction) { Text(p.Text!, x, bar - t.Size * 0.68f, fmt); x += Measure(p.Text!, fmt); continue; }
            float nw = Measure(p.Num!, small), dw = Measure(p.Den!, small), w = Math.Max(nw, dw) + t.Size * 0.3f;
            Text(p.Num!, x + (w - nw) / 2, bar - Tall(small) - t.Size * 0.02f, small);
            Text(p.Den!, x + (w - dw) / 2, bar + t.Size * 0.04f, small);
            var stroke = Math.Max(1.2f, t.Size * 0.07f);
            ds.DrawLine(x + t.Size * 0.08f, bar, x + w - t.Size * 0.08f, bar, halo, stroke + 2.5f);
            ds.DrawLine(x + t.Size * 0.08f, bar, x + w - t.Size * 0.08f, bar, t.Color, stroke);
            x += w;
        }
    }
}
