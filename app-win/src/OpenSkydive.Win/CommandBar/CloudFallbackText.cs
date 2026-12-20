using System.Text.Json;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The sentence the command bar shows when the picked planner failed during a task (src/agent/fallback.js, issue
/// #43): why it failed (quota, key, busy, network, error) and either that the cloud model took the task over or,
/// with no cloud model (gap signed_out or no_plan), what the user can do next. The service sends codes only;
/// app/Sources/OpenSkydive/CloudFallbackText.swift is the macOS twin.
/// </summary>
public static class CloudFallbackText
{
    static readonly string[] Reasons = ["quota", "key", "busy", "network"];

    /// <summary>The answer with the sentence before it; unchanged when the run did not fail over.</summary>
    public static string Wrap(string answer, JsonElement? fallback)
    {
        if (fallback is not { } f || !f.TryGetProperty("reason", out var r) || r.ValueKind != JsonValueKind.String) return answer;
        var reason = Reasons.Contains(r.GetString()) ? r.GetString()! : "error";
        var from = Str(f, "from") ?? Loc.T("Fallback_TheModel");
        if (Str(f, "to") is { } to)
        {
            var said = string.Format(Loc.T($"Fallback_TookOver_{reason}"), from, to);
            return answer.Length == 0 ? said : $"{said}\n\n{answer}";
        }
        var next = Str(f, "gap") == "no_plan" ? Loc.T("Fallback_NextPlan") : Loc.T("Fallback_NextSignIn");
        return $"{string.Format(Loc.T($"Fallback_Failed_{reason}"), from)} {next}\n\n{answer}";
    }

    static string? Str(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
