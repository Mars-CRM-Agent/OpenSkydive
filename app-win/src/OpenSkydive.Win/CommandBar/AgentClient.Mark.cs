using System.Text.Json;

namespace OpenSkydive.CommandBar;

/// <summary>The mark event (mark_screen, src/point/mark.js): a numbered ring or red pen strokes on the point overlay.</summary>
public sealed partial class AgentClient
{
    static AgentEvent? DecodeMark(JsonElement root, string? run) =>
        GetString(root, "shape") == "board" ? DecodeBoard(root, run)
        : ParsePoint(root) is { } at
            ? new AgentEvent.Mark(run, at, GetString(root, "label"), root.TryGetProperty("seconds", out var s) && s.TryGetDouble(out var sv) ? sv : 6, ParseStrokes(root))
            : null;

    /// <summary>The screen board (BoardModel.cs): a drawing, a wipe, or both (a fix call wipes first).</summary>
    static AgentEvent.Board? DecodeBoard(JsonElement root, string? run)
    {
        // GET /events replays recent events to a new connection: a board drawn before this app connected belongs to a
        // page that may have moved since, so only a fresh one (the service stamps t in ms) is drawn.
        if (root.TryGetProperty("t", out var ts) && ts.TryGetDouble(out var t) && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - t > 15000) return null;
        var drawing = root.TryGetProperty("board", out var b) && b.ValueKind == JsonValueKind.Object ? BoardDrawing.Parse(b) : null;
        var clear = root.TryGetProperty("clear", out var c) && c.ValueKind == JsonValueKind.True;
        return drawing is null && !clear ? null : new AgentEvent.Board(run, drawing, clear);
    }

    /// <summary>A mark's pen strokes: [[[x, y], ...], ...], each with 2 or more points.</summary>
    static IReadOnlyList<ScreenPoint[]> ParseStrokes(JsonElement o)
    {
        if (!o.TryGetProperty("strokes", out var all) || all.ValueKind != JsonValueKind.Array) return [];
        var list = new List<ScreenPoint[]>();
        foreach (var s in all.EnumerateArray())
        {
            if (s.ValueKind != JsonValueKind.Array) continue;
            var pts = s.EnumerateArray().Where(p => p.ValueKind == JsonValueKind.Array && p.GetArrayLength() == 2 && p[0].TryGetDouble(out _) && p[1].TryGetDouble(out _))
                .Select(p => new ScreenPoint(p[0].GetDouble(), p[1].GetDouble())).ToArray();
            if (pts.Length >= 2) list.Add(pts);
        }
        return list;
    }
}
