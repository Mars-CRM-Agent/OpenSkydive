using System.Text.Json.Serialization;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>Snapshot of <c>GET /health</c> used by the command bar's status row.</summary>
public sealed record HealthStatus
{
    /// <summary>The service answered: GET /health carries no "ok" field, so its name says it is ours.</summary>
    [JsonIgnore] public bool Ok => Name == "openskydive";
    [JsonPropertyName("name")] public string? Name { get; init; }
    /// <summary>GET /health `agent`: the run the service has in progress (null field: a service that does not report it).</summary>
    [JsonPropertyName("agent")] public RunInfo? Run { get; init; }
    public sealed record RunInfo([property: JsonPropertyName("active_run")] string? ActiveRun);
    [JsonPropertyName("model")] public string? Model { get; init; }
    [JsonPropertyName("provider")] public string? Provider { get; init; }
    [JsonPropertyName("models")] public ModelStatus? Models { get; init; }
    [JsonPropertyName("decider")] public DeciderStatus? Decider { get; init; }
}

public sealed record ModelStatus
{
    public sealed record ClientInfo([property: JsonPropertyName("name")] string Name);
    public sealed record QuotaInfo(
        [property: JsonPropertyName("kind")] string Kind,
        [property: JsonPropertyName("remaining")] int? Remaining,
        [property: JsonPropertyName("limit")] int? Limit);
    public sealed record TokenInfo(
        [property: JsonPropertyName("used")] int? Used,
        [property: JsonPropertyName("quota")] QuotaInfo? Quota);
    public sealed record McpInfo(
        [property: JsonPropertyName("provider")] string? Provider,
        [property: JsonPropertyName("model")] string? Model,
        [property: JsonPropertyName("client")] ClientInfo? Client,
        [property: JsonPropertyName("tokens")] TokenInfo? Tokens);
    public sealed record AgentInfo(
        [property: JsonPropertyName("provider")] string? Provider,
        [property: JsonPropertyName("model")] string? Model,
        [property: JsonPropertyName("kind")] string? Kind,
        // Where it runs (cloud, local, key, live: src/status.js); null from older services.
        [property: JsonPropertyName("source")] string? Source = null);

    [JsonPropertyName("mcp")] public McpInfo? Mcp { get; init; }
    [JsonPropertyName("agent")] public AgentInfo? Agent { get; init; }

    public string McpLabel
    {
        get
        {
            var model = Mcp?.Model ?? Mcp?.Provider ?? Loc.T("Bar_Model");
            var quota = Mcp?.Tokens?.Quota?.Kind switch
            {
                "unlimited" => Loc.T("Bar_Unlimited"),
                "remaining" => Loc.Format("Bar_Left", ShortCount(Mcp.Tokens.Quota.Remaining ?? 0)),
                _ => Loc.T("Bar_QuotaUnknown"),
            };
            var used = Mcp?.Tokens?.Used is { } u ? Loc.Format("Bar_Used", ShortCount(u)) : "";
            return $"{model} · {quota}{used}";
        }
    }

    /// <summary>With a source, the Agent menu's word for where the planner runs (Cloud, Local, Your API key).</summary>
    public string AgentLabel => $"{Agent?.Model ?? Agent?.Provider ?? Loc.T("Bar_Model")} · {Agent?.Source switch
    {
        "cloud" => Loc.T("Agent_SourceCloud"),
        "local" => Loc.T("Agent_SourceLocal"),
        "key" => Loc.T("Agent_SourceKey"),
        _ => Loc.Word(Agent?.Kind ?? "local"),
    }}";

    public string AgentGlyph => Agent?.Kind switch
    {
        "streaming" => "\uE720", // Microphone
        "hosted" => "\uE753",    // Cloud
        _ => "\uE950",           // Component / CPU
    };

    public static string ShortCount(int n) => n switch
    {
        >= 1_000_000 => $"{n / 1_000_000.0:0.0}M",
        >= 1_000 => $"{n / 1_000.0:0.0}k".Replace(".0k", "k"),
        _ => n.ToString(),
    };
}

public sealed record DeciderStatus
{
    public sealed record BridgeInfo(
        [property: JsonPropertyName("id")] int Id,
        [property: JsonPropertyName("client")] string Client,
        [property: JsonPropertyName("model")] string? Model,
        [property: JsonPropertyName("active")] bool Active)
    {
        public string Label => string.IsNullOrEmpty(Model) ? Client : $"{Client} ({Model})";
    }

    public sealed record ProviderInfo(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("model")] string Model,
        [property: JsonPropertyName("kind")] string Kind,
        // Where it runs: cloud, local, key (own API key or a relay) or live (src/agent/decider.js); null from older services.
        [property: JsonPropertyName("source")] string? Source = null,
        // A live video service's display name (Gemini Live, Doubao Seed-Realtime 1.0, Mars-Live 1.0).
        [property: JsonPropertyName("label")] string? Label = null,
        // A live video service on the user's own key with no key yet: the menu opens Settings › Model for it (issue #246).
        // Its "realtime" kind (gemini-live, doubao), which Settings › Model › Live video opens on.
        [property: JsonPropertyName("needs_key")] string? NeedsKey = null,
        [property: JsonPropertyName("down")] bool? Down = null);

    [JsonPropertyName("decider")] public string Decider { get; init; } = "auto";
    [JsonPropertyName("provider")] public string Provider { get; init; } = "";
    /// <summary>Live video on, and the service it runs on or would turn on with (src/agent/decider.js).</summary>
    [JsonPropertyName("realtime")] public bool Realtime { get; init; }
    [JsonPropertyName("live_provider")] public string LiveProvider { get; init; } = "";
    [JsonPropertyName("delegating")] public bool Delegating { get; init; }
    [JsonPropertyName("bridges")] public List<BridgeInfo> Bridges { get; init; } = [];
    [JsonPropertyName("providers")] public List<ProviderInfo> Providers { get; init; } = [];
}
