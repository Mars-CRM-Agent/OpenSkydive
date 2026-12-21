using System.Text.Json;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// What the command bar says when a task had trouble (src/agent/fallback.js and receipts.js, issue #43). Founder
/// 2026-12-21: a task that recovered (the cloud model took over, or a call was retried) never reads as failed; it
/// says what happened, that it was recovered, and what the failed calls cost. A task that really could not finish
/// says so and still says what it cost. Credits come only from the final event's <c>billing</c>, built from the
/// server's receipts; without it nothing is said about credits. app/Sources/OpenSkydive/CloudFallbackText.swift is
/// the macOS twin.
/// </summary>
public static class CloudFallbackText
{
    static readonly string[] Reasons = ["quota", "key", "busy", "network"];

    public static string Wrap(string answer, bool ok, JsonElement? fallback, JsonElement? billing)
    {
        var reason = fallback is { } f && f.TryGetProperty("reason", out var r) && r.ValueKind == JsonValueKind.String
            ? (Reasons.Contains(r.GetString()) ? r.GetString()! : "error") : null;
        var from = (fallback is { } f2 ? Str(f2, "from") : null) ?? Loc.T("Fallback_TheModel");
        var to = fallback is { } f3 ? Str(f3, "to") : null;
        var said = new List<string>();
        var detail = answer;
        if (ok)
        {
            if (reason is not null && to is not null)
            {
                said.Add(string.Format(Loc.T($"Fallback_TookOver_{reason}"), from, to));
                said.Add(Loc.T("Fallback_OwnKeyFree"));
            }
            else if (Num(billing, "failed") is > 0 and var failed)
                said.Add(string.Format(Loc.T("Fallback_Retried"), failed));
            if (billing is { } b) said.AddRange(Credits(b, before: false));
        }
        else
        {
            said.Add(reason is not null ? string.Format(Loc.T($"Fallback_Failed_{reason}"), from) : Loc.T("Fallback_NotFinished"));
            if (fallback is { } g && Str(g, "gap") is { } gap)
                said.Add(gap == "no_plan" ? Loc.T("Fallback_NextPlan") : Loc.T("Fallback_NextSignIn"));
            if (reason is not null && to is null) said.Add(Loc.T("Fallback_OwnKeyFree"));
            if (billing is { } b) said.AddRange(Credits(b, before: true));
            var raw = answer.StartsWith("Error: ") ? answer[7..] : answer;
            detail = raw.Length == 0 ? "" : string.Format(Loc.T("Fallback_Details"), raw);
        }
        if (said.Count == 0) return answer;
        var head = said.Aggregate("", (a, s) => a.Length == 0 || a.EndsWith('。') ? a + s : $"{a} {s}"); // no space after "。"
        return detail.Length == 0 ? head : $"{head}\n\n{detail}";
    }

    /// <summary>What the failed calls and the rest cost, from the server's receipts.</summary>
    public static IEnumerable<string> Credits(JsonElement b, bool before)
    {
        var failed = Num(b, "failed") ?? 0;
        var failedCredits = Dbl(b, "failed_credits");
        var charged = Dbl(b, "charged");
        if (failed > 0)
            yield return failedCredits > 0 ? string.Format(Loc.T("Fallback_FailedCharged"), Fmt(failedCredits))
                                           : string.Format(Loc.T("Fallback_FailedFree"), failed);
        if (charged > 0)
            yield return string.Format(Loc.T(before ? "Fallback_StepsUsed" : "Fallback_CloudUsed"), Fmt(charged));
        else if (failed == 0 && before)
            yield return Loc.T("Fallback_NoCharge");
    }

    static string? Str(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    static int? Num(JsonElement? o, string name) =>
        o is { } e && e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : null;
    static double Dbl(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
    static string Fmt(double v) => v == Math.Round(v) ? ((long)v).ToString() : v.ToString("0.##");
}
