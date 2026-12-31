using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace OpenSkydive.Win.Shell;

/// <summary>One provider as GET /providers lists it (src/providers.js listProviders); never a key.</summary>
public sealed class RelayProvider
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("base_url")] public string? BaseUrl { get; set; }
    [JsonPropertyName("model")] public string? Model { get; set; }
    [JsonPropertyName("format")] public string? Format { get; set; }
    [JsonPropertyName("convention")] public string? Convention { get; set; }
    [JsonPropertyName("fallbacks")] public List<string>? Fallbacks { get; set; }
    /// <summary>Where the key comes from: saved, app, env, config, command or none.</summary>
    [JsonPropertyName("key")] public string Key { get; set; } = "none";
    [JsonPropertyName("in_use")] public List<string> InUse { get; set; } = [];
    /// <summary>The maker whose mark the card shows (src/model-brand.js); null keeps the initials tile.</summary>
    [JsonPropertyName("brand")] public string? Brand { get; set; }

    public string Host => Uri.TryCreate(BaseUrl, UriKind.Absolute, out var u) ? u.Host : BaseUrl ?? "";
    public string Signature => $"{Name}|{BaseUrl}|{Model}|{Format}|{Convention}|{Key}|{string.Join(",", InUse)}|{string.Join(",", Fallbacks ?? [])}|{Brand}";
}

public sealed class RelayList
{
    [JsonPropertyName("ok")] public bool? Ok { get; set; }
    [JsonPropertyName("planner_note")] public string? PlannerNote { get; set; }
    [JsonPropertyName("providers")] public List<RelayProvider>? Providers { get; set; }
    [JsonPropertyName("error")] public string? Error { get; set; }
}

public sealed class RelayTest
{
    [JsonPropertyName("ok")] public bool? Ok { get; set; }
    [JsonPropertyName("format")] public string? Format { get; set; }
    [JsonPropertyName("status")] public int? Status { get; set; }
    [JsonPropertyName("ms")] public int? Ms { get; set; }
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("hint")] public string? Hint { get; set; }
    [JsonPropertyName("reason")] public string? Reason { get; set; }
    [JsonPropertyName("models")] public List<string>? Models { get; set; }
    [JsonPropertyName("model_listed")] public bool? ModelListed { get; set; }
}

public sealed class RelaySetResult
{
    [JsonPropertyName("ok")] public bool? Ok { get; set; }
    [JsonPropertyName("error")] public string? Error { get; set; }
    /// <summary>A refused input's code and the values it names (src/providers.js ProviderInputError), worded by RelayParts.InputError.</summary>
    [JsonPropertyName("code")] public string? Code { get; set; }
    [JsonPropertyName("params")] public Dictionary<string, string>? Params { get; set; }
    [JsonPropertyName("test")] public RelayTest? Test { get; set; }
    [JsonPropertyName("switched")] public string? Switched { get; set; }
}

/// <summary>
/// Settings &gt; Model &gt; Relays and custom APIs talks to the service's /providers routes (src/provider-ops.js), the same
/// code an agent reaches over MCP (execute_action providers.*), as the macOS RelayClient.swift. A key typed in the
/// relay dialog goes to the service once, in the request body to 127.0.0.1, and is never shown again.
/// </summary>
public static class RelayClient
{
    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(50) };

    public static async Task<RelayList?> List(Uri baseUri)
    {
        try { return JsonSerializer.Deserialize<RelayList>(await Http.GetStringAsync(new Uri(baseUri, "/providers"))); }
        catch { return null; }
    }

    static async Task<T?> Post<T>(Uri baseUri, string op, JsonObject body) where T : class
    {
        try
        {
            using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            using var resp = await Http.PostAsync(new Uri(baseUri, "/providers/" + op), content);
            if (!resp.IsSuccessStatusCode) return null;
            return JsonSerializer.Deserialize<T>(await resp.Content.ReadAsStringAsync());
        }
        catch { return null; }
    }

    public static Task<RelayTest?> Test(Uri b, JsonObject body) => Post<RelayTest>(b, "test", body);
    public static Task<RelaySetResult?> Set(Uri b, JsonObject body) => Post<RelaySetResult>(b, "set", body);
    public static Task<RelayList?> Use(Uri b, string name) => Post<RelayList>(b, "use", new JsonObject { ["name"] = name, ["for"] = "both" });
    public static Task<RelayList?> Remove(Uri b, string name) => Post<RelayList>(b, "remove", new JsonObject { ["name"] = name });

    /// <summary>The prompt behind "Let an agent set it up": placeholders, never a key, and this service's MCP address.</summary>
    public static string AgentPrompt(int port) => Loc.Format("Relay_AgentPrompt", port);
}
