using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>The purchase funnel of the usage log (docs/usage-log.md "Purchase funnel"), as the macOS PurchaseFunnel.swift:
/// the credits strip shown and its Top up, the plans dialog opened (from Settings, the strip, the strip once credits ran
/// out, or a link) and the plan picked. The service records checkout_open itself. Fire and forget: a failure never
/// touches the purchase. Only values from closed lists.</summary>
public static class PurchaseFunnel
{
    public static void Send(string name, JsonObject? props = null) =>
        _ = Task.Run(async () => { try { await AccountClient.Funnel(name, props ?? new JsonObject()); } catch { } });

    /// <summary><paramref name="entry"/>: settings, strip, exhausted or link.</summary>
    public static void PlansOpened(string entry) => Send("plans_sheet_open", new JsonObject { ["entry"] = entry });

    /// <summary>The strip's entry: exhausted once the plan's credits are used up.</summary>
    public static string StripEntry(double? share) => (share ?? 1) <= 0 ? "exhausted" : "strip";

    public static void PlanPicked(string plan, string method, string currency) =>
        Send("plan_pick", new JsonObject { ["plan"] = plan, ["method"] = method, ["currency"] = currency });

    /// <summary>The strip's props: its band (CreditsWatch.Band) and the running plan.</summary>
    public static JsonObject Strip(int band, string? plan)
    {
        var props = new JsonObject { ["band"] = band };
        if (plan is not null) props["plan"] = plan;
        return props;
    }
}
