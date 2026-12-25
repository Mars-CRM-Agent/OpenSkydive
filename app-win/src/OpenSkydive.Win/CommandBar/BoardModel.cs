using System.Numerics;
using System.Text.Json;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>A coloured polyline of the screen board, in physical pixels (src/point/board.js).</summary>
public sealed record BoardPath(Vector2[] Points, Color Color, float Width, Color? Fill, bool Dashed, int Item);

/// <summary>A text block of the screen board: top-left corner, lines, colour, letter size in physical pixels.</summary>
public sealed record BoardText(float X, float Y, string[] Lines, Color Color, float Size, int Item);

/// <summary>The window the drawings belong to (its handle and frame when the screen was looked at).</summary>
public sealed record BoardAnchor(long Window, int X, int Y, int Width, int Height);

/// <summary>
/// What one mark_screen call with items draws (docs/screen-board.md), the Windows twin of BoardModel.swift: decoded
/// from the mark event {shape: "board", board: {id, paths, texts, anchor}, clear?}. The service placed everything;
/// the app only strokes, fills and writes (BoardOverlay), and BoardWatch keeps it with its page.
/// </summary>
public sealed record BoardDrawing(string Id, IReadOnlyList<BoardPath> Paths, IReadOnlyList<BoardText> Texts, BoardAnchor? Anchor,
    IReadOnlyList<(float L, float T, float R, float B)>? Print = null)
{
    /// <summary>Items in the order they appear.</summary>
    public int Items => Math.Max(Paths.Count > 0 ? Paths.Max(p => p.Item) : -1, Texts.Count > 0 ? Texts.Max(t => t.Item) : -1) + 1;

    public static BoardDrawing? Parse(JsonElement o)
    {
        var paths = new List<BoardPath>();
        if (o.TryGetProperty("paths", out var ps) && ps.ValueKind == JsonValueKind.Array)
            foreach (var p in ps.EnumerateArray())
            {
                if (!p.TryGetProperty("pts", out var pts) || pts.ValueKind != JsonValueKind.Array) continue;
                var points = pts.EnumerateArray().Where(q => q.ValueKind == JsonValueKind.Array && q.GetArrayLength() == 2)
                    .Select(q => new Vector2((float)q[0].GetDouble(), (float)q[1].GetDouble())).ToArray();
                if (points.Length < 2) continue;
                var color = Hex(Str(p, "color")) ?? Blue;
                var fill = p.TryGetProperty("fill", out var f) && f.ValueKind == JsonValueKind.True ? Hex(Str(p, "fillColor")) ?? color : (Color?)null;
                paths.Add(new BoardPath(points, color, (float)Num(p, "width", 2.6), fill, p.TryGetProperty("dash", out var d) && d.ValueKind == JsonValueKind.True, (int)Num(p, "item", 0)));
            }
        var texts = new List<BoardText>();
        if (o.TryGetProperty("texts", out var ts) && ts.ValueKind == JsonValueKind.Array)
            foreach (var t in ts.EnumerateArray())
            {
                if (!t.TryGetProperty("lines", out var ls) || ls.ValueKind != JsonValueKind.Array) continue;
                var lines = ls.EnumerateArray().Select(l => l.GetString() ?? "").ToArray();
                texts.Add(new BoardText((float)Num(t, "x", 0), (float)Num(t, "y", 0), lines, Hex(Str(t, "color")) ?? Blue, (float)Num(t, "size", 24), (int)Num(t, "item", 0)));
            }
        if (paths.Count == 0 && texts.Count == 0) return null;
        BoardAnchor? anchor = null;
        if (o.TryGetProperty("anchor", out var a) && a.ValueKind == JsonValueKind.Object && a.TryGetProperty("id", out var id) && id.TryGetInt64(out var hwnd))
            anchor = new BoardAnchor(hwnd, (int)Num(a, "x", 0), (int)Num(a, "y", 0), (int)Num(a, "width", 0), (int)Num(a, "height", 0));
        // The page's printed lines inside the anchor window, [x0, y0, x1, y1]: the result card keeps off them too.
        var print = new List<(float, float, float, float)>();
        if (o.TryGetProperty("print", out var pr) && pr.ValueKind == JsonValueKind.Array)
            foreach (var b in pr.EnumerateArray())
                if (b.ValueKind == JsonValueKind.Array && b.GetArrayLength() == 4 && b.EnumerateArray().All(v => v.ValueKind == JsonValueKind.Number))
                {
                    var v = b.EnumerateArray().Select(e => (float)e.GetDouble()).ToArray();
                    if (v[2] > v[0] && v[3] > v[1]) print.Add((v[0], v[1], v[2], v[3]));
                }
        return new BoardDrawing(Str(o, "id") ?? Guid.NewGuid().ToString("N")[..8], paths, texts, anchor, print);
    }

    static readonly Color Blue = Color.FromArgb(255, 10, 132, 255);
    static string? Str(JsonElement o, string k) => o.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    static double Num(JsonElement o, string k, double d) => o.TryGetProperty(k, out var v) && v.TryGetDouble(out var x) ? x : d;

    /// <summary>"#RRGGBB" -> opaque colour; null for anything else.</summary>
    public static Color? Hex(string? s) =>
        s is { Length: 7 } && s[0] == '#' && uint.TryParse(s[1..], System.Globalization.NumberStyles.HexNumber, null, out var v)
            ? Color.FromArgb(255, (byte)(v >> 16), (byte)(v >> 8), (byte)v) : null;

    /// <summary>Light colours get a dark halo, dark ones a light halo, so both read on a page or a desktop.</summary>
    public static Color Halo(Color c, double alpha) =>
        0.2126 * c.R + 0.7152 * c.G + 0.0722 * c.B > 140 ? Color.FromArgb((byte)(alpha * 140), 0, 0, 0) : Color.FromArgb((byte)(alpha * 180), 255, 255, 255);
}

public abstract partial record AgentEvent
{
    /// <summary>The screen board (mark_screen items, src/point/board-mark.js): a drawing kept until cleared; Clear wipes the board first.</summary>
    public sealed record Board(string? RunId, BoardDrawing? Drawing, bool Clear) : AgentEvent(RunId);
}
