using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Keys an agent or a relay card saved through the service (src/provider-keys.js): provider-keys.json in the state
/// folder. The app never reads a key from it; it only checks that one exists and drops one when a key pasted under
/// Settings &gt; Model &gt; Provider replaces it, since the service prefers this file over Credential Manager
/// (macOS: SavedKeyFile.swift).
/// </summary>
public static class SavedKeyFile
{
    public static string Path => Environment.GetEnvironmentVariable("OPENSKYDIVE_KEYS_FILE") is { Length: > 0 } p
        ? p : System.IO.Path.Combine(AppPrefs.StateDir, "provider-keys.json");

    static JsonObject Read()
    {
        try { return JsonNode.Parse(File.ReadAllText(Path)) as JsonObject ?? new JsonObject(); }
        catch { return new JsonObject(); }
    }

    public static bool Has(string provider) =>
        !string.IsNullOrEmpty(provider) && Read()[provider] is JsonValue v && v.TryGetValue<string>(out var s) && s.Length > 0;

    /// <summary>Moves one entry to a new name, or removes it (newName null).</summary>
    public static void Move(string provider, string? newName = null)
    {
        var keys = Read();
        if (!keys.TryGetPropertyValue(provider, out var key) || key is null) return;
        keys.Remove(provider);
        if (!string.IsNullOrEmpty(newName)) keys[newName] = key.DeepClone();
        try
        {
            var tmp = Path + ".app.tmp";
            File.WriteAllText(tmp, keys.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            File.Move(tmp, Path, overwrite: true);
        }
        catch { } // the service's copy stays; a pasted key then loses to it until the relay card is edited
    }
}
