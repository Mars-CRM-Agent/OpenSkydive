using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The app's side of pairing and of command bars a paired app opens (docs/clients/pairing.md), as macOS
/// PairedBar.swift. It holds the service's /ui/stream with the key in &lt;state&gt;\ui-key.json, shows the pairing
/// window for <c>pair</c> events and opens the bar for <c>bar_open</c>: text filled in, never sent; voice mode listens
/// with the bar's own listening state. While such a bar is open, what the user sends goes to POST /ui/bar/submit, where
/// every step waits for the paired app's approval.
/// </summary>
public static class PairedBar
{
    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = Timeout.InfiniteTimeSpan };
    static Uri? baseUri;
    static HudWindow? hud;
    static DispatcherQueue? dispatcher;
    static CancellationTokenSource? cts;
    static string? session;

    public static event Action<PairRequest>? Pair;
    public static event Action<string>? PairClosed;

    public sealed record PairRequest(string Id, string ClientName, string Code, DateTime Expires, IReadOnlyList<string>? Scopes = null);
    public sealed record PairedApp(string Id, string Name, string? Platform, IReadOnlyList<string> Scopes, string Created);

    public static void Attach(HudWindow window, string serviceUrl, DispatcherQueue queue)
    {
        hud = window;
        dispatcher = queue;
        baseUri = new Uri(serviceUrl.EndsWith('/') ? serviceUrl : serviceUrl + "/");
        cts?.Cancel();
        cts = new CancellationTokenSource();
        _ = Listen(cts.Token);
    }

    static string? Key()
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppPrefs.StateDir, "ui-key.json")));
            return doc.RootElement.TryGetProperty("key", out var k) ? k.GetString() : null;
        }
        catch { return null; }
    }

    static async Task Listen(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var key = Key();
                if (baseUri != null && key != null)
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(baseUri, "ui/stream"));
                    req.Headers.Add("X-OpenSkydive-UI-Key", key);
                    using var resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                    if (resp.IsSuccessStatusCode)
                    {
                        using var reader = new StreamReader(await resp.Content.ReadAsStreamAsync(ct));
                        while (await reader.ReadLineAsync(ct) is { } line)
                        {
                            if (!line.StartsWith("data: ", StringComparison.Ordinal)) continue;
                            var json = line[6..];
                            dispatcher?.TryEnqueue(() => Handle(json));
                        }
                    }
                }
            }
            catch when (!ct.IsCancellationRequested) { /* the service restarted: reconnect */ }
            catch { return; }
            try { await Task.Delay(2000, ct); } catch { return; }
        }
    }

    static void Handle(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var o = doc.RootElement;
            switch (Str(o, "type"))
            {
                case "pair":
                    var ttl = o.TryGetProperty("expires_in", out var e) && e.TryGetDouble(out var s) ? s : 120;
                    if (Str(o, "pair_id") is { } id && Str(o, "code") is { } code)
                        Pair?.Invoke(new PairRequest(id, Str(o, "client_name") ?? "?", code, DateTime.UtcNow.AddSeconds(ttl),
                            o.TryGetProperty("scopes", out var sc) && sc.ValueKind == JsonValueKind.Array ? sc.EnumerateArray().Select(x => x.GetString() ?? "").ToList() : null));
                    break;
                case "pair_closed":
                    if (Str(o, "pair_id") is { } closed) PairClosed?.Invoke(closed);
                    break;
                case "bar_open":
                    Open(o);
                    break;
                case "bar_close":
                    // The service ended a Mars-owned bar (Mars signed out, the pairing was removed): close it, quietly.
                    if (Str(o, "bar_session") is { } closing && closing == session) { session = null; hud?.Hide(); }
                    break;
            }
        }
        catch (Exception ex) { CrashLog.Note($"paired bar event: {ex.Message}"); }
    }

    static void Open(JsonElement o)
    {
        if (hud == null || Str(o, "bar_session") is not { } id) return;
        session = id;
        if (Str(o, "prefill") is { Length: > 0 } prefill) hud.Model.Text = prefill;
        var focus = !o.TryGetProperty("focus", out var f) || f.ValueKind != JsonValueKind.False;
        hud.Show(takeKey: focus, listenOnOpen: false);
        var mic = "off";
        if (Str(o, "mode") == "voice")
        {
            if (RequirementsChecker.MicrophonePresent() && RequirementsChecker.IsMicrophonePrivacyAllowed())
            {
                if (!hud.Model.IsListening) hud.Model.ToggleListening();
                mic = "listening";
            }
            else mic = "permission_needed";
        }
        _ = Post("ui/bar/state", new Dictionary<string, object?> { ["bar_session"] = id, ["state"] = "shown", ["mic"] = mic });
    }

    /// <summary>The bar closed: the paired app's session ends with it.</summary>
    public static void BarHidden()
    {
        if (session is not { } id) return;
        session = null;
        _ = Post("ui/bar/state", new Dictionary<string, object?> { ["bar_session"] = id, ["state"] = "hidden" });
    }

    /// <summary>A send from a bar a paired app opened (AgentClient.RunAsync); null when no such bar is open.</summary>
    public static async Task<AgentStartResult?> SubmitAsync(string instruction, Dictionary<string, object?>? context)
    {
        if (session is not { } id) return null;
        var body = new Dictionary<string, object?> { ["bar_session"] = id, ["instruction"] = instruction };
        if (context != null) body["context"] = context;
        var (status, doc) = await Post("ui/bar/submit", body);
        if (status is >= 200 and < 300 && doc is { } d && Str(d.RootElement, "run_id") is { } run) return new(true, run);
        if (status == 410) session = null;
        return new(false, doc is { } m ? Str(m.RootElement, "message") ?? $"HTTP {status}" : Loc.T("Pair_ServiceUnreachable"));
    }

    public static Task Decide(string pairId, bool allow) => Post("ui/pair/decide", new Dictionary<string, object?> { ["pair_id"] = pairId, ["allow"] = allow });

    public static Task Revoke(string id) => Post("ui/paired/revoke", new Dictionary<string, object?> { ["id"] = id });

    public static async Task<List<PairedApp>> ListAsync()
    {
        var (status, doc) = await Send(HttpMethod.Get, "ui/paired", null);
        var list = new List<PairedApp>();
        if (status != 200 || doc == null || !doc.RootElement.TryGetProperty("clients", out var arr)) return list;
        foreach (var c in arr.EnumerateArray())
        {
            var scopes = c.TryGetProperty("scopes", out var sc) ? sc.EnumerateArray().Select(x => x.GetString() ?? "").ToList() : new List<string>();
            list.Add(new PairedApp(Str(c, "id") ?? "", Str(c, "client_name") ?? Str(c, "client") ?? "?", Str(c, "platform"), scopes, (Str(c, "created_at") ?? "").Split('T')[0]));
        }
        return list;
    }

    static Task<(int, JsonDocument?)> Post(string path, Dictionary<string, object?> body) => Send(HttpMethod.Post, path, body);

    static async Task<(int, JsonDocument?)> Send(HttpMethod method, string path, Dictionary<string, object?>? body)
    {
        if (baseUri == null || Key() is not { } key) return (0, null);
        try
        {
            using var req = new HttpRequestMessage(method, new Uri(baseUri, path));
            req.Headers.Add("X-OpenSkydive-UI-Key", key);
            if (body != null) req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, new MediaTypeHeaderValue("application/json"));
            using var c = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            using var resp = await Http.SendAsync(req, c.Token);
            var text = await resp.Content.ReadAsStringAsync(c.Token);
            JsonDocument? doc = null;
            try { doc = JsonDocument.Parse(text); } catch { /* not JSON */ }
            return ((int)resp.StatusCode, doc);
        }
        catch { return (0, null); }
    }

    static string? Str(JsonElement o, string name) => o.ValueKind == JsonValueKind.Object && o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
