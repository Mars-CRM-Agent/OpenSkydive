using System.Text.RegularExpressions;

namespace OpenSkydive.CommandBar;

/// <summary>The vendor-free live video words of a paired app's bar (MarsBarWords), with no UI dependency so
/// tests/MarsBarNamesTests can check them. `live` is the localized "Live video" word.</summary>
public static class MarsBarNames
{
    static readonly Regex Vendor = new(@"\b(Gemini Live|Gemini|Google)\b", RegexOptions.IgnoreCase);

    /// <summary>The planner /health names is a live video service (status.js: kind "streaming", source "live").</summary>
    public static bool IsLive(string? kind, string? source) => kind == "streaming" || source == "live";

    /// <summary>The row of the live service at `index` among `count`: "Live video", or "Live video 2" when there are several.</summary>
    public static string Row(int index, int count, string live) => count > 1 ? $"{live} {index + 1}" : live;

    /// <summary>"Gemini Live", and a bare "Gemini" or "Google", read `live`.</summary>
    public static string Scrub(string text, string live) => Vendor.Replace(text, live);
}
