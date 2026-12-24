using System.Text.RegularExpressions;

namespace OpenSkydive.CommandBar;

/// <summary>The vendor-free live video words of a paired app's bar (MarsBarWords), with no UI dependency so
/// tests/MarsBarNamesTests can check them. `live` is the localized "Live video" word.</summary>
public static class MarsBarNames
{
    static readonly Regex LiveName = new(@"\bGemini Live\b", RegexOptions.IgnoreCase);
    // A live service's own error (src/voice/live.js "Gemini Live: ...", src/agent/realtime.js "<provider>: ...").
    static readonly Regex LiveError = new(@"^\s*(Gemini Live|gemini-live)\s*:", RegexOptions.IgnoreCase);
    static readonly Regex Vendor = new(@"\b(Gemini|Google)\b", RegexOptions.IgnoreCase);

    /// <summary>The planner /health names is a live video service (status.js: kind "streaming", source "live").</summary>
    public static bool IsLive(string? kind, string? source) => kind == "streaming" || source == "live";

    /// <summary>The row of the live service at `index` among `count`: "Live video", or "Live video 2" when there are several.</summary>
    public static string Row(int index, int count, string live) => count > 1 ? $"{live} {index + 1}" : live;

    /// <summary>"Gemini Live" reads `live` anywhere. A bare "Gemini" or "Google" reads `live` only in a live service's own
    /// error or status (`final` false and the text starts "Gemini Live:" or "gemini-live:"), never in a run's answer, where
    /// "Opened Google Chrome" is the model's own words.</summary>
    public static string Scrub(string text, string live, bool final)
    {
        if (final || !LiveError.IsMatch(text)) return LiveName.Replace(text, live);
        return Vendor.Replace(LiveName.Replace(LiveError.Replace(text, live + ":"), live), live);
    }
}
