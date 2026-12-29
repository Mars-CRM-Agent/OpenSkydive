using System.Text.Json;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// What the command bar says when a task had trouble (src/agent/fallback.js, failure.js and receipts.js, issue #43).
/// Founder 2026-12-21: say exactly what went wrong and what to do next; a cause that can be named is told, not handed
/// to the cloud model, and nothing is charged while a task recovers. A task the cloud model finished (only for a
/// cause that cannot be named) says so and what its part cost. Credits come only from the final event's
/// <c>billing</c>, built from the server's receipts; without it nothing is said about credits.
/// app/Sources/OpenSkydive/CloudFallbackText.swift is the macOS twin.
/// </summary>
public static class CloudFallbackText
{
    static readonly string[] Reasons = ["quota", "credits", "plan", "key", "model", "busy", "timeout", "local", "network"];

    public static string Wrap(string answer, bool ok, JsonElement? fallback, JsonElement? billing)
    {
        var reason = fallback is { } f && f.TryGetProperty("reason", out var r) && r.ValueKind == JsonValueKind.String
            ? (Reasons.Contains(r.GetString()) ? r.GetString()! : "error") : null;
        var from = (fallback is { } f2 ? Str(f2, "from") : null) ?? Loc.T("Fallback_TheModel");
        var to = fallback is { } f3 ? Str(f3, "to") : null;
        var hosted = fallback is { } f4 && f4.TryGetProperty("hosted", out var h) && h.ValueKind == JsonValueKind.True;
        // The user's own live video service (issue #246).
        var live = fallback is { } f5 && f5.TryGetProperty("live", out var lv) && lv.ValueKind == JsonValueKind.True;
        var said = new List<string>();
        var detail = answer;
        if (ok)
        {
            if (reason is not null && to is not null)
            {
                said.Add(string.Format(Loc.T("Fallback_TookOver_error"), from, to));
                if (Num(billing, "waived") is > 0) said.Add(Loc.T("Fallback_CloudFree"));
            }
            else if (Num(billing, "failed") is > 0 and var failed)
                said.Add(string.Format(Loc.T("Fallback_Retried"), failed));
            if (billing is { } b) said.AddRange(Credits(b, before: false));
        }
        else
        {
            // An unfinished task is refunded (src/agent/refund.js): the number is the server's answer.
            var refunded = billing is { } rb ? Dbl(rb, "refunded") : 0;
            if (reason is not null)
            {
                said.Add(string.Format(Loc.T($"Fallback_Failed_{reason}"), from));
                if (refunded > 0) said.Add(string.Format(Loc.T("Fallback_Refunded"), Fmt(refunded)));
                said.Add(Loc.T(NextStep(reason, hosted, live)));
                if (!hosted) said.Add(Loc.T("Fallback_OwnKeyFree"));
            }
            else said.Add(refunded > 0 ? string.Format(Loc.T("Fallback_NotFinishedRefunded"), Fmt(refunded)) : Loc.T("Fallback_NotFinished"));
            if (billing is { } b) said.AddRange(Credits(b, before: true));
            var raw = answer.StartsWith("Error: ") ? answer[7..] : answer;
            detail = raw.Length == 0 ? "" : string.Format(Loc.T("Fallback_Details"), raw);
        }
        if (said.Count == 0) return answer;
        var head = said.Aggregate("", (a, s) => a.Length == 0 || a.EndsWith('。') ? a + s : $"{a} {s}"); // no space after "。"
        return detail.Length == 0 ? head : $"{head}\n{detail}"; // one line break: a blank line left a wide gap in the card (founder 2026-12-21)
    }

    /// <summary>What the failed calls and the rest cost, from the server's receipts.</summary>
    public static IEnumerable<string> Credits(JsonElement b, bool before)
    {
        var failed = Num(b, "failed") ?? 0;
        var failedCredits = Dbl(b, "failed_credits");
        var charged = Dbl(b, "charged");
        var refunded = Dbl(b, "refunded");
        if (failed > 0)
            yield return failedCredits > 0 ? string.Format(Loc.T("Fallback_FailedCharged"), Fmt(failedCredits))
                                           : string.Format(Loc.T("Fallback_FailedFree"), failed);
        var refund = Str(b, "refund");
        if (charged > 0)
            yield return string.Format(Loc.T(before ? "Fallback_StepsUsed" : "Fallback_CloudUsed"), Fmt(charged));
        else if (failed == 0 && before && refunded == 0 && refund != "sign_in")
            yield return Loc.T("Fallback_NoCharge");
        if (refund == "cap") yield return Loc.T("Fallback_RefundCap");
        else if (refund == "unavailable") yield return Loc.T("Fallback_RefundUnavailable");
        else if (refund == "sign_in") yield return Loc.T("Fallback_RefundSignIn");
    }

    /// <summary>The resource key of what the user can do next. A hosted model's own trouble only waits. A key failure
    /// of the user's own live video service also names the way back: Live video off in the Agent menu (issue #246).</summary>
    public static string NextStep(string reason, bool hosted, bool live = false) => reason switch
    {
        "key" when live && !hosted => "Fallback_Next_key_live",
        "quota" or "credits" or "plan" or "model" or "local" => $"Fallback_Next_{reason}",
        "key" => hosted ? "Fallback_Next_signin" : "Fallback_Next_key",
        _ when hosted => "Fallback_Next_hosted",
        "busy" or "timeout" or "network" => $"Fallback_Next_{reason}",
        _ => "Fallback_Next_error",
    };

    static string? Str(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    static int? Num(JsonElement? o, string name) =>
        o is { } e && e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : null;
    static double Dbl(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
    /// <summary>Credits as the server keeps them (3 decimals), without trailing zeros: 3.125, 9.07, 2.</summary>
    static string Fmt(double v) => v.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
}
