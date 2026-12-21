using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Reads config.json the way the service's JSON.parse does (src/config.js), so a file the service runs on never
/// breaks the app. A hand-edited config often holds a key twice (a second "provider" line added under the first):
/// JSON.parse keeps the last one, while a <see cref="JsonNode"/> parse succeeds and then throws ArgumentException on
/// the first lookup, which took the app down when Settings opened (issue #108). Here the last value wins, and a value
/// of the wrong type reads as absent instead of throwing.
/// </summary>
public static class LooseJson
{
    /// <summary>Parses text into nodes, keeping the last of duplicate keys; throws <see cref="JsonException"/> on invalid JSON.</summary>
    public static JsonNode? Parse(string text)
    {
        using var doc = JsonDocument.Parse(text);
        return Convert(doc.RootElement);
    }

    static JsonNode? Convert(JsonElement e)
    {
        switch (e.ValueKind)
        {
            case JsonValueKind.Object:
                var obj = new JsonObject();
                foreach (var p in e.EnumerateObject()) obj[p.Name] = Convert(p.Value);
                return obj;
            case JsonValueKind.Array:
                var arr = new JsonArray();
                foreach (var item in e.EnumerateArray()) arr.Add(Convert(item));
                return arr;
            case JsonValueKind.Null:
            case JsonValueKind.Undefined:
                return null;
            default:
                return JsonValue.Create(e.Clone());
        }
    }

    /// <summary>The node's string, or null when it is absent or not a string.</summary>
    public static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    /// <summary>The node's boolean, or null when it is absent or not a boolean.</summary>
    public static bool? Bool(JsonNode? n) => n is JsonValue v && v.TryGetValue<bool>(out var b) ? b : null;
}
