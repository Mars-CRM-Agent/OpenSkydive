using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.Win.Shell;

public sealed record HighRiskConsent(
    string Id,
    string? RunId,
    string AppId,
    string AppName,
    string RiskKind,
    string Text,
    string Detail,
    int ExpiresIn);

public sealed record HighRiskGrant(string Id, string Name, string Kind, string GrantedAt);

public abstract record ConsentEvent
{
    public sealed record Asked(HighRiskConsent Consent) : ConsentEvent;
    public sealed record Closed(string Id, bool Allowed) : ConsentEvent;
}

/// <summary>
/// Local HTTP/SSE client for high-risk app authorization prompts and permanent grant management
/// (src/consent/routes.js). Every request carries X-OpenSkydive-Consent-Key from consent-key.json
/// in the state directory so only the OpenSkydive app can answer prompts or revoke grants.
/// </summary>
public sealed class ConsentClient(Func<Uri> baseUri)
{
    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = Timeout.InfiniteTimeSpan };

    static string? ReadKey()
    {
        try
        {
            var envDir = Environment.GetEnvironmentVariable("OPENSKYDIVE_LOG_DIR");
            var dir = string.IsNullOrWhiteSpace(envDir) ? AppPrefs.StateDir : envDir;
            var path = Path.Combine(dir, "consent-key.json");
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            return doc.RootElement.TryGetProperty("key", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() : null;
        }
        catch { return null; }
    }

    HttpRequestMessage? Request(HttpMethod method, string path)
    {
        if (ReadKey() is not { Length: > 0 } key) return null;
        var req = new HttpRequestMessage(method, new Uri(baseUri(), path));
        req.Headers.Add("X-OpenSkydive-Consent-Key", key);
        return req;
    }

    async Task<JsonElement?> PostAsync(string path, Dictionary<string, object?> body, double seconds = 5)
    {
        try
        {
            using var req = Request(HttpMethod.Post, path);
            if (req is null) return null;
            req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
            using var resp = await Http.SendAsync(req, cts.Token);
            if (!resp.IsSuccessStatusCode) return null;
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(cts.Token));
            return doc.RootElement.Clone();
        }
        catch { return null; }
    }

    public Task AnswerAsync(string id, string decision, string? reason = null)
    {
        var body = new Dictionary<string, object?> { ["consent_id"] = id, ["decision"] = decision };
        if (reason is not null) body["reason"] = reason;
        return PostAsync("/ui/consent", body);
    }

    public async Task<List<HighRiskGrant>?> ListGrantsAsync()
    {
        try
        {
            using var req = Request(HttpMethod.Get, "/ui/consent/grants");
            if (req is null) return null;
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            using var resp = await Http.SendAsync(req, cts.Token);
            if (!resp.IsSuccessStatusCode) return null;
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(cts.Token));
            if (!doc.RootElement.TryGetProperty("grants", out var arr) || arr.ValueKind != JsonValueKind.Array) return [];
            var list = new List<HighRiskGrant>();
            foreach (var item in arr.EnumerateArray())
            {
                string Str(string n) => item.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
                var id = Str("id");
                if (id.Length > 0) list.Add(new HighRiskGrant(id, Str("name"), Str("kind"), Str("grantedAt")));
            }
            return list;
        }
        catch { return null; }
    }

    public async Task<bool> RevokeGrantAsync(string appId)
    {
        if (await PostAsync("/ui/consent/revoke", new() { ["app_id"] = appId }) is not { } json) return false;
        return json.TryGetProperty("revoked", out var r) && r.ValueKind == JsonValueKind.True;
    }

    public async IAsyncEnumerable<ConsentEvent> EventsAsync([EnumeratorCancellation] CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            HttpResponseMessage? resp = null;
            StreamReader? reader = null;
            try
            {
                using var req = Request(HttpMethod.Get, "/ui/consent/stream");
                if (req is not null) resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                if (resp is { IsSuccessStatusCode: true }) reader = new StreamReader(await resp.Content.ReadAsStreamAsync(ct));
            }
            catch { /* service starting or unavailable; retry below */ }
            if (reader is not null)
            {
                while (true)
                {
                    string? line;
                    try { line = await reader.ReadLineAsync(ct); } catch { break; }
                    if (line is null) break;
                    if (line.StartsWith("data:", StringComparison.Ordinal) && Decode(line[5..]) is { } ev) yield return ev;
                }
                reader.Dispose();
                yield return new ConsentEvent.Closed("", false);
            }
            resp?.Dispose();
            try { await Task.Delay(1000, ct); } catch (OperationCanceledException) { yield break; }
        }
    }

    internal static ConsentEvent? Decode(string payload)
    {
        try
        {
            using var doc = JsonDocument.Parse(payload);
            var o = doc.RootElement;
            string? Str(string name) => o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            if (Str("consent_id") is not { } id) return null;
            return Str("type") switch
            {
                "consent" when Str("kind") == "high_risk_app" => new ConsentEvent.Asked(new HighRiskConsent(
                    id,
                    Str("run_id"),
                    Str("app_id") ?? "",
                    Str("app_name") ?? "",
                    Str("risk_kind") ?? "sensitive",
                    Str("text") ?? "",
                    Str("detail") ?? "",
                    o.TryGetProperty("expires_in", out var ex) && ex.TryGetInt32(out var n) ? n : 60)),
                "consent_closed" => new ConsentEvent.Closed(id, o.TryGetProperty("allowed", out var a) && a.ValueKind == JsonValueKind.True),
                _ => null,
            };
        }
        catch (JsonException) { return null; }
    }
}
