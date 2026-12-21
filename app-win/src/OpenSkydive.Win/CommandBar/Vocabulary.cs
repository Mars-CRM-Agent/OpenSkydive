namespace OpenSkydive.CommandBar;

/// <summary>
/// The user's voice vocabulary (Settings &gt; Voice), as the macOS Vocabulary.swift: entries split by commas,
/// semicolons or lines. A plain entry is a term the recognizers (Doubao hotwords, Mars Voice phrases) and the
/// rewrite are told to expect; an entry "heard =&gt; meant" (also → or -&gt;) is in addition a fixed correction,
/// applied to every take as it is heard, whatever the engine, before the rewrite.
/// </summary>
public static class Vocabulary
{
    public readonly record struct Correction(string Heard, string Meant);

    /// <summary>Product and app names every take expects, after the user's own (as Vocabulary.swift's builtIn).</summary>
    public static readonly string[] BuiltIn =
    [
        "Mars", "MarsDataAI", "Mars Voice", "Orca", "Pinterest",
        "OpenSkydive", "Device Hub", "文件传输助手", "剪映", "微信", "WeChat", "iPhone", "iPad",
        "Claude", "Claude Code", "Codex", "Antigravity", "Cursor", "Edge", "File Explorer", "Terminal",
        "Figma", "Slack", "Notion", "Calculator",
    ];

    static readonly char[] Separators = [',', '，', '\n', '\r', ';', '；'];
    static readonly string[] Arrows = ["=>", "→", "->"];

    /// <summary>Terms (what is meant) and fixed corrections, in the order written.</summary>
    public static (List<string> Terms, List<Correction> Corrections) Parse(string? text)
    {
        var terms = new List<string>();
        var corrections = new List<Correction>();
        foreach (var raw in (text ?? "").Split(Separators, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var arrow = Arrows.FirstOrDefault(a => raw.Contains(a, StringComparison.Ordinal));
            if (arrow is null) { terms.Add(raw); continue; }
            var parts = raw.Split(arrow).Select(p => p.Trim()).ToArray();
            if (parts.Length != 2 || parts[0].Length == 0 || parts[1].Length == 0) continue;
            corrections.Add(new Correction(parts[0], parts[1]));
            terms.Add(parts[1]);
        }
        return (terms, corrections);
    }

    /// <summary>Deduplicated terms (case ignored, at most 100 of at most 40 characters) for hotwords and the rewrite:
    /// the user's first, then the built-in ones.</summary>
    public static string[] Terms(string? text) =>
        [.. Parse(text).Terms.Concat(BuiltIn).Where(w => w.Length is > 0 and <= 40).DistinctBy(w => w.ToLowerInvariant()).Take(100)];

    /// <summary>Applies the fixed corrections to a take, ignoring case.</summary>
    public static string Correct(string text, string? vocabulary) =>
        Parse(vocabulary).Corrections.Aggregate(text,
            (t, c) => t.Replace(c.Heard, c.Meant, StringComparison.OrdinalIgnoreCase));
}
