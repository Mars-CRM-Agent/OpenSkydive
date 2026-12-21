using System.Text.Json;

namespace OpenSkydive.CommandBar;

/// <summary>The mark event (mark_screen, src/point/mark.js): a numbered ring or red pen strokes on the point overlay.</summary>
public sealed partial class AgentClient
{
    static AgentEvent.Mark? DecodeMark(JsonElement root, string? run) =>
        ParsePoint(root) is { } at
            ? new AgentEvent.Mark(run, at, GetString(root, "label"), root.TryGetProperty("seconds", out var s) && s.TryGetDouble(out var sv) ? sv : 6, ParseStrokes(root))
            : null;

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
