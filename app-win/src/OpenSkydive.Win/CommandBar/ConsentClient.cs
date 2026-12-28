using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>A payment question opened (<see cref="Asked"/>) or ended (<see cref="Closed"/>; an empty id: the service went away).</summary>
public abstract record ConsentEvent
{
    public sealed record Asked(PaymentConsent Consent) : ConsentEvent;
    public sealed record Closed(string Id, bool Allowed) : ConsentEvent;
    /// <summary><c>buttons</c>: spoken answers are off for the open question; only Agree and Decline answer it.</summary>
    public sealed record Notice(string Id, string Kind) : ConsentEvent;
    /// <summary>After a spoken yes to a payment: say the amount or click Pay (src/consent/step.js).</summary>
    public sealed record Step(string Id, AmountStep Amount) : ConsentEvent;
}

/// <summary>
/// The app's side of the payment question (docs/payment-consent.md, src/consent/routes.js), as macOS ConsentClient.swift:
/// a stream that brings the question and its end, and the answers. Every request carries the consent key, a file in the
/// user's own state folder, so nothing else on the port can answer. While no stream is open the service pays nothing.
/// </summary>
public sealed class ConsentClient(string baseUrl)
{
    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = Timeout.InfiniteTimeSpan };
    readonly Uri baseUri = new(baseUrl.EndsWith('/') ? baseUrl : baseUrl + "/");

    /// <summary>Written by the service on its first start (src/consent/key.js).</summary>
    static string? Key()
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppPrefs.StateDir, "consent-key.json")));
            return doc.RootElement.GetProperty("key").GetString();
        }
        catch { return null; }
    }

    HttpRequestMessage? Request(HttpMethod method, string path)
    {
        if (Key() is not { } key) return null;
        var req = new HttpRequestMessage(method, new Uri(baseUri, path));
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

    /// <param name="reason">"stopped" or "closed" when the answer is no because of those; null for the Decline capsule.</param>
    public Task AnswerAsync(string id, bool allow, string? reason = null)
    {
        var body = new Dictionary<string, object?> { ["consent_id"] = id, ["allow"] = allow };
        if (reason is not null) body["reason"] = reason;
        return PostAsync("ui/consent", body);
    }

    /// <summary>The question in the account's online voice, PCM16 mono; null when there is none (the bar stays silent).</summary>
    public async Task<(byte[] Pcm, int Rate)?> SpeechAsync(string id)
    {
        if (await PostAsync("ui/consent/speak", new() { ["consent_id"] = id }, 20) is not { } json) return null;
        if (!json.TryGetProperty("audio", out var a) || a.ValueKind != JsonValueKind.String) return null;
        try
        {
            var pcm = Convert.FromBase64String(a.GetString()!);
            return pcm.Length < 2 ? null : (pcm, json.TryGetProperty("rate", out var r) && r.TryGetInt32(out var n) ? n : 24000);
        }
        catch (FormatException) { return null; }
    }

    /// <summary>The question has been played, or there is no voice: words said from now on can answer it.</summary>
    public Task AskedAsync(string id) => PostAsync("ui/consent/asked", new() { ["consent_id"] = id });

    /// <summary>Words the user said; the service decides whether they are a plain yes or no, and from <paramref name="sounds"/>
    /// (<see cref="SpokenSounds"/>) whether anything else was said right before. <paramref name="wordsAgo"/>: since the
    /// first words of a voice-mode take.</summary>
    public Task HeardAsync(string id, string text, TimeSpan? startedAgo, TimeSpan? wordsAgo, long[][] sounds)
    {
        var body = new Dictionary<string, object?> { ["consent_id"] = id, ["text"] = text, ["sounds"] = sounds };
        if (wordsAgo is { } words) body["words_ms_ago"] = (long)words.TotalMilliseconds;
        if (startedAgo is { } ago) body["started_ms_ago"] = (long)ago.TotalMilliseconds;
        return PostAsync("ui/consent/heard", body);
    }

    /// <summary>Follows the stream until cancelled; it is open whenever the service is up.</summary>
    public async IAsyncEnumerable<ConsentEvent> EventsAsync([EnumeratorCancellation] CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            HttpResponseMessage? resp = null;
            StreamReader? reader = null;
            try
            {
                using var req = Request(HttpMethod.Get, "ui/consent/stream");
                if (req is not null) resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                if (resp is { IsSuccessStatusCode: true }) reader = new StreamReader(await resp.Content.ReadAsStreamAsync(ct));
            }
            catch { /* the service is not up: tried again below */ }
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
                yield return new ConsentEvent.Closed("", false); // the service went away with its question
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
                "consent" when Str("kind") != "high_risk_app" => new ConsentEvent.Asked(new PaymentConsent(id, Str("run_id"), Str("text") ?? "",
                    ButtonsOnly: o.TryGetProperty("voice", out var voice) && voice.ValueKind == JsonValueKind.False)),
                "consent_note" => new ConsentEvent.Notice(id, Str("note") ?? ""),
                "consent_closed" => new ConsentEvent.Closed(id, o.TryGetProperty("allowed", out var a) && a.ValueKind == JsonValueKind.True),
                "consent_step" => new ConsentEvent.Step(id, new AmountStep(Str("amount_text"), o.TryGetProperty("voice", out var v) && v.ValueKind == JsonValueKind.True,
                    DateTime.UtcNow.AddSeconds(o.TryGetProperty("expires_in", out var e) && e.TryGetDouble(out var left) ? left : 10), Str("retry"))),
                _ => null,
            };
        }
        catch (JsonException) { return null; }
    }
}
