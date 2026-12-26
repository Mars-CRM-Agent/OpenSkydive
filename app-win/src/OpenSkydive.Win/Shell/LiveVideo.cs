using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Settings &gt; Model &gt; Live video, as the macOS LiveVideo.swift: turns on a realtime planner that sees the
/// app it works on as video, without editing config.json. Two services: Gemini Live (src/agent/realtime.js) and
/// Doubao Seed-Realtime (src/agent/doubao.js). On means agent.realtime true, a provider whose "realtime" names
/// the picked service with the picked model, and that provider as agent.provider, which the service prefers over
/// a hosted model (src/agent/runs.js plannerName), so signed-in and signed-out users both run it on their own key.
/// The key sits in Credential Manager under the provider's name (<see cref="ModelKeys"/>).
/// Signed in with a plan that includes Mars-Live (account `live`), the service picker offers it first: no key, no
/// provider entry; on means agent.realtime true and agent.provider <see cref="HostedProvider"/>, which the service
/// adds from the account (docs/account.md "Mars-Live").
/// </summary>
public static class LiveVideo
{
    /// <summary>A realtime service: the provider's "realtime" value, the provider the app adds, its models (first = default).</summary>
    public sealed record Service(string Kind, string ProviderName, string[] Models);

    /// <summary>Gemini Live models take video over bidiGenerateContent (listed 2026-12-18; the first is the one
    /// measured); Doubao Seed-Realtime 1.0 is session model 1.3.0.0 (measured 2026-12-20).</summary>
    public static readonly Service Gemini = new("gemini-live", "gemini-live", ["gemini-3.1-flash-live-preview", "gemini-4-live", "gemini-3.8-live"]);
    public static readonly Service Doubao = new("doubao", "doubao-live", ["1.3.0.0"]);
    public static readonly Service[] Services = [Gemini, Doubao];
    public static readonly string DefaultModel = Gemini.Models[0];

    /// <summary>The service's Mars-Live provider (src/account/index.js LIVE_PROVIDER) and the service picker's value
    /// for it: no key and no provider entry, agent.provider names it (docs/account.md "Mars-Live").</summary>
    public const string HostedProvider = "openskydive-cloud-live";
    public const string Hosted = "mars-live";
    public const string HostedFallbackName = "Mars-Live 1.0";

    /// <summary>The service the Agent menu sent the user to Settings for, until the pane takes it.</summary>
    public static string? Requested;

    public static Service ServiceOf(string kind) => Services.FirstOrDefault(s => s.Kind == kind) ?? Gemini;

    static string? KindOf(ProviderItem p) =>
        p.Raw["realtime"] is JsonValue v && v.TryGetValue<string>(out var k) && Services.Any(s => s.Kind == k) ? k : null;

    /// <summary>The provider of the picked service: the one with the service's own name, else any of that service.</summary>
    public static ProviderItem? Provider(ConfigStore c, string? kind = null)
    {
        var s = ServiceOf(kind ?? c.LiveService);
        return c.Providers.FirstOrDefault(p => p.Name == s.ProviderName && KindOf(p) == s.Kind) ?? c.Providers.FirstOrDefault(p => KindOf(p) == s.Kind);
    }

    public static string Name(ConfigStore c, string? kind = null) => Provider(c, kind)?.Name ?? ServiceOf(kind ?? c.LiveService).ProviderName;

    /// <summary>On when agent.realtime is set and agent.provider is Mars-Live or a realtime provider; that picks the service.</summary>
    public static void Load(ConfigStore c, JsonObject agent)
    {
        var realtime = agent["realtime"] is JsonValue v && v.TryGetValue<bool>(out var on) && on;
        var planner = c.Providers.FirstOrDefault(p => p.Name == c.AgentProvider && KindOf(p) != null);
        if (realtime && c.AgentProvider == HostedProvider)
        {
            c.LiveService = Hosted;
            c.LiveOn = true;
        }
        else
        {
            c.LiveService = (planner != null ? KindOf(planner) : null) ?? c.Providers.Select(KindOf).FirstOrDefault(k => k != null) ?? Gemini.Kind;
            c.LiveOn = realtime && planner != null;
        }
        c.LiveWasOn = c.LiveOn;
        var models = ServiceOf(c.LiveService).Models;
        c.LiveModel = Provider(c) is { } p && models.Contains(p.Model) ? p.Model : models[0];
    }

    /// <summary>Before a save: on makes Mars-Live the planner, or adds or updates the provider of the picked service
    /// and makes it the planner; off hands the planner back when it was Mars-Live or a realtime provider.</summary>
    public static void Apply(ConfigStore c)
    {
        // Sent here from the menu and still no key: keep what runs now rather than switch to a service that cannot.
        if (c.LiveOn && c.LiveService == c.LiveAskedKey && !HasKey(c)) return;
        if (c.LiveOn && c.LiveService == Hosted)
        {
            c.AgentProvider = HostedProvider;
        }
        else if (c.LiveOn)
        {
            var s = ServiceOf(c.LiveService);
            if (Provider(c) is { } p) p.Model = c.LiveModel;
            else c.Providers.Add(new ProviderItem(new JsonObject
            {
                ["name"] = s.ProviderName, ["realtime"] = s.Kind, ["model"] = c.LiveModel, ["convention"] = "norm1000", ["stream"] = true
            }));
            c.AgentProvider = Name(c);
        }
        else if (c.LiveWasOn && c.Providers.Any(p => p.Name == c.AgentProvider && KindOf(p) != null))
        {
            c.AgentProvider = "";
        }
        else if (c.LiveWasOn && c.AgentProvider == HostedProvider)
        {
            c.AgentProvider = "";
        }
        c.LiveWasOn = c.LiveOn;
    }

    /// <summary>A key the service (the picked one unless <paramref name="kind"/> names another) can use: pasted (Credential Manager), or named by apiKeyEnv / apiKeyCommand.</summary>
    public static bool HasKey(ConfigStore c, string? kind = null)
    {
        if (ModelKeys.Has(Name(c, kind))) return true;
        var raw = Provider(c, kind)?.Raw;
        return raw != null && (raw["apiKeyEnv"] != null || raw["apiKeyCommand"] != null || raw["apiKey"] != null);
    }
}
