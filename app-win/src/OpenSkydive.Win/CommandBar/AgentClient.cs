using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.CommandBar;

public readonly record struct ScreenPoint(double X, double Y);

public abstract partial record AgentEvent(string? RunId)
{
    public sealed record Status(string? RunId, string State, string? Message) : AgentEvent(RunId);
    public sealed record Step(string? RunId, string? AgentId, string? Agent, string? App, string? Action, string? Label, ScreenPoint? Point) : AgentEvent(RunId);
    public sealed record Text(string? RunId, string Delta) : AgentEvent(RunId);
    /// <summary><paramref name="Code"/>: "no_model" when signed out with no usable model, "no_plan" when signed in without a trial or plan, "hosted_off" when signed in with the hosted model off and the local model not running, "no_agent" with no decider attached (src/agent/no-agent.js).</summary>
    public sealed record Final(string? RunId, bool Ok, string Result, string? Code = null, bool OfferSignIn = false) : AgentEvent(RunId);
    /// <summary>Spoken feedback: the live-video planner's own voice (src/agent/voiceout.js), sent live, never replayed.
    /// One of: <paramref name="Audio"/> (PCM16 LE mono at <paramref name="Rate"/>), <paramref name="Words"/> (what that
    /// audio says, for the echo filter) or <paramref name="Flush"/> (the generation was interrupted).</summary>
    public sealed record Voice(string? RunId, int Gen, byte[]? Audio, int Rate, string? Words, string? Flush, string? Error = null) : AgentEvent(RunId)
    {
        public string Key => $"{RunId ?? "-"}#{Gen}";
    }
    /// <summary>A planner drawing on screen (mark_screen; AgentClient.Mark.cs): a ring at At, or red pen Strokes, in physical pixels.</summary>
    public sealed record Mark(string? RunId, ScreenPoint At, string? Label, double Seconds, IReadOnlyList<ScreenPoint[]> Strokes) : AgentEvent(RunId);
}

public readonly record struct AgentStartResult(bool Started, string Value);
/// <summary><paramref name="Feedback"/>: the take was "别说话了" (false) or "打开语音反馈" (true) (src/agent/voicecmd.js); <paramref name="By"/> "echo": only the computer's own voice;
/// <paramref name="Exit"/>: "退出" / "stop" ("voice") or "quit OpenSkydive" ("app"), src/agent/exitcmd.js.</summary>
public readonly record struct IntentVerdict(bool Instruction, string Reason, string? Text, bool? Feedback = null, string? By = null, string? Exit = null);

/// <summary>HTTP and SSE client for the local OpenSkydive service (<c>127.0.0.1:18790</c>).</summary>
public sealed partial class AgentClient
{
    static readonly HttpClient SharedHttp = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = Timeout.InfiniteTimeSpan };
    readonly Uri baseUri;

    public AgentClient(string baseUrl = "http://127.0.0.1:18790")
    {
        baseUri = new Uri(baseUrl.EndsWith('/') ? baseUrl : baseUrl + "/");
    }

    public async Task<HealthStatus?> HealthAsync(CancellationToken ct = default)
    {
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(3));
            using var resp = await SharedHttp.GetAsync(new Uri(baseUri, "health"), cts.Token);
            if (!resp.IsSuccessStatusCode) return null;
            var json = await resp.Content.ReadAsStringAsync(cts.Token);
            return JsonSerializer.Deserialize<HealthStatus>(json);
        }
        catch { return null; }
    }

    public async Task<AgentStartResult> RunAsync(string instruction, Dictionary<string, object?>? context = null, string? thread = null, bool onboarding = false)
    {
        var body = new Dictionary<string, object?> { ["instruction"] = instruction };
        if (context is not null) body["context"] = context;
        if (thread is not null) body["thread"] = thread;
        if (onboarding) body["onboarding"] = "own"; // the onboarding own task: its start and end go to the usage log
        // Voice feedback on: outside live video the service speaks the run's lines with Gemini TTS (src/agent/tts.js).
        body["speak"] = OpenSkydive.Win.Shell.AppPrefs.Shared.SpeakReplies;
        body["ui_lang"] = OpenSkydive.Win.Shell.Loc.CurrentLanguage;
        try
        {
            var (status, doc) = await PostAsync("agent", body, TimeSpan.FromSeconds(10));
            if (status == 404) return new(false, "the agent loop is not in this service yet");
            if (status is < 200 or >= 300) return new(false, $"HTTP {status}");
            var id = GetString(doc, "run_id") ?? GetString(doc, "id") ?? "run";
            return new(true, id);
        }
        catch (Exception ex) { return new(false, ex.Message); }
    }

    public async Task<string?> SteerAsync(string? runId, string text, Dictionary<string, object?>? context = null)
    {
        var body = new Dictionary<string, object?> { ["text"] = text };
        if (runId is not null) body["run_id"] = runId;
        if (context is not null) body["context"] = context;
        body["ui_lang"] = OpenSkydive.Win.Shell.Loc.CurrentLanguage;
        try
        {
            var (status, doc) = await PostAsync("agent/steer", body, TimeSpan.FromSeconds(10));
            return status is >= 200 and < 300 ? GetString(doc, "run_id") : null;
        }
        catch { return null; }
    }

    /// <summary><paramref name="spoken"/>: what spoken feedback said lately, so its echo is left out;
    /// <paramref name="commandsOnly"/>: only the voice-command check, no model (push-to-talk).</summary>
    public async Task<IntentVerdict?> IntentAsync(string text, bool rewrite = false, IReadOnlyList<string>? vocabulary = null, int timeoutSeconds = 10,
        IReadOnlyList<string>? spoken = null, bool commandsOnly = false, bool ptt = false, bool probe = false, int? quietMs = null)
    {
        var body = new Dictionary<string, object?>
        {
            ["text"] = text,
            ["rewrite"] = rewrite,
            ["vocabulary"] = vocabulary ?? [],
        };
        if (spoken is { Count: > 0 }) body["spoken"] = spoken;
        // How long the voice was silent when the take began; sent even when the app no longer keeps the line: the
        // service checks its own lines of the last 10 s, and a take can arrive some seconds after the pause.
        if (quietMs is { } quiet) body["voice_quiet_ms"] = quiet;
        if (commandsOnly) body["commands_only"] = true;
        if (probe) body["probe"] = true; // mid-take text: only the exit word list, no side effects
        if (ptt) body["ptt"] = true; // push-to-talk: the service skips the rewrite when nothing may be misheard
        try
        {
            var (status, doc) = await PostAsync("agent/intent", body, TimeSpan.FromSeconds(timeoutSeconds));
            if (status is < 200 or >= 300 || !doc.RootElement.TryGetProperty("instruction", out var inst) || inst.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                return new(true, $"HTTP {status}", null);
            bool? feedback = doc.RootElement.TryGetProperty("voice_feedback", out var vf) && vf.ValueKind is JsonValueKind.True or JsonValueKind.False ? vf.GetBoolean() : null;
            return new(inst.GetBoolean(), GetString(doc, "reason") ?? "", GetString(doc, "text"), feedback, GetString(doc, "by"), GetString(doc, "exit"));
        }
        catch { return null; }
    }

    /// <summary>A voice take's text so far, or <paramref name="drop"/> (POST /agent/early, src/agent/early.js):
    /// an "open &lt;app&gt;" at its head starts at once. Returns the app the service opened, if any.</summary>
    public async Task<string?> EarlyAsync(string take, string? text, bool drop = false)
    {
        var body = new Dictionary<string, object?> { ["take"] = take, ["drop"] = drop };
        if (text is not null) body["text"] = text;
        try
        {
            var (status, doc) = await PostAsync("agent/early", body, TimeSpan.FromSeconds(3));
            return status is >= 200 and < 300 ? GetString(doc, "app") : null;
        }
        catch { return null; }
    }

    /// <summary>Stops a run: null once the service confirms it ended (it answers then, at most 5 s: src/agent/stopwait.js;
    /// 404 means no such run, so nothing is left running; an older service answers at once), else why not.</summary>
    public async Task<string?> StopAsync(string? runId)
    {
        try
        {
            var body = runId is null ? new Dictionary<string, object?>() : new Dictionary<string, object?> { ["run_id"] = runId };
            var (status, doc) = await PostAsync("agent/stop", body, TimeSpan.FromSeconds(8));
            using (doc)
            {
                if (status == 404) return null;
                if (status is < 200 or >= 300) return $"HTTP {status}";
                return doc.RootElement.TryGetProperty("stopped", out var s) && s.ValueKind == JsonValueKind.False ? "still running" : null;
            }
        }
        catch (Exception e) { return e.Message; }
    }

    /// <summary>POST /point: one point shot (PointMarks); null when the service could not take it.</summary>
    public async Task<(string Batch, int N)?> PointAsync(Dictionary<string, object?> body)
    {
        try
        {
            var (status, doc) = await PostAsync("point", body, TimeSpan.FromSeconds(25));
            if (status is < 200 or >= 300 || GetString(doc, "batch") is not { } batch) return null;
            var n = doc.RootElement.TryGetProperty("mark", out var m) && m.TryGetProperty("n", out var nn) && nn.TryGetInt32(out var v) ? v : 1;
            return (batch, n);
        }
        catch { return null; }
    }

    /// <summary>GET /point: the folder point shots are kept in (Settings > Voice).</summary>
    public async Task<string?> PointFolderAsync()
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var text = await SharedHttp.GetStringAsync(new Uri(baseUri, "point"), cts.Token);
            using var doc = JsonDocument.Parse(text);
            return GetString(doc, "folder");
        }
        catch { return null; }
    }

    public async Task SetDeciderAsync(Dictionary<string, object?> body)
    {
        try { await PostAsync("agent/decider", body, TimeSpan.FromSeconds(5)); }
        catch { }
    }

    public async IAsyncEnumerable<AgentEvent> EventsAsync([EnumeratorCancellation] CancellationToken ct)
    {
        string? lastEventId = null;
        while (!ct.IsCancellationRequested)
        {
            HttpResponseMessage? resp = null;
            Stream? stream = null;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(baseUri, "events"));
                req.Headers.Accept.ParseAdd("text/event-stream");
                if (!string.IsNullOrEmpty(lastEventId)) req.Headers.TryAddWithoutValidation("Last-Event-ID", lastEventId);
                resp = await SharedHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                if (resp.IsSuccessStatusCode)
                    stream = await resp.Content.ReadAsStreamAsync(ct);
            }
            catch { }

            if (stream is not null)
            {
                using var reader = new StreamReader(stream, Encoding.UTF8);
                while (!ct.IsCancellationRequested)
                {
                    string? line;
                    try { line = await reader.ReadLineAsync(ct); }
                    catch { break; }
                    if (line is null) break;
                    if (line.StartsWith("id:", StringComparison.Ordinal)) { lastEventId = line[3..].Trim(); continue; }
                    if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                    var ev = DecodeEvent(line[5..].Trim());
                    if (ev is not null) yield return ev;
                }
                stream.Dispose();
            }
            resp?.Dispose();

            try { await Task.Delay(TimeSpan.FromSeconds(3), ct); }
            catch (OperationCanceledException) { yield break; }
        }
    }

    public static AgentEvent? DecodeEvent(string payload)
    {
        try
        {
            using var doc = JsonDocument.Parse(payload);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var tProp) || tProp.ValueKind != JsonValueKind.String) return null;
            var type = tProp.GetString();
            var run = GetString(root, "run_id") ?? GetString(root, "run");
            return type switch
            {
                "status" => new AgentEvent.Status(run, GetString(root, "state") ?? GetString(root, "status") ?? "", GetString(root, "message")),
                "step" => DecodeStep(root, run),
                "task" => SideTasks.Decode(root, run),
                "text" or "delta" => new AgentEvent.Text(run, GetString(root, "delta") ?? GetString(root, "text") ?? ""),
                // code "no_model": signed out with no usable model; "no_plan": signed in without a trial or plan;
                // "hosted_off": signed in, hosted model off, local model not running (issue #332); "no_agent": no decider
                // attached (src/agent/no-agent.js). Shown in UI language.
                "final" or "done" or "answer" => OpenSkydive.Win.Shell.Loc.Answering(OpenSkydive.Win.Shell.Loc.LastAnswer = GetString(root, "lang"), () => DecodeFinal(root, run)),
                "voice" => DecodeVoice(root, run),
                "mark" => DecodeMark(root, run),
                _ => null,
            };
        }
        catch { return null; }
    }

    // A code's own sentence stays as it is, with what the task cost after it; any other answer gets the sentences of
    // CloudFallbackText (issue #43): a recovered task never reads as failed, and credits come from the server's receipts.
    static AgentEvent.Final DecodeFinal(JsonElement root, string? run)
    {
        var ok = GetBool(root, "ok", true);
        // A run refused in a browser left off (issue #65) names it: code "browser_off:<id>" (BrowserControl.Names).
        var code = root.TryGetProperty("browser_off", out var bo) && bo.ValueKind == JsonValueKind.Object && GetString(bo, "id") is { } bid
            ? $"browser_off:{bid}" : GetString(root, "code");
        JsonElement? billing = root.TryGetProperty("billing", out var bl) && bl.ValueKind == JsonValueKind.Object ? bl : null;
        JsonElement? fallback = root.TryGetProperty("fallback", out var fb) && fb.ValueKind == JsonValueKind.Object ? fb : null;
        string? fixedText = code switch
        {
            "no_model" => OpenSkydive.Win.Shell.Loc.T("Agent_NoModel"),
            "no_plan" => OpenSkydive.Win.Shell.Loc.T("Agent_NoPlan"),
            "free_used" => OpenSkydive.Win.Shell.Loc.T("Agent_FreeUsed"),
            "hosted_off" => OpenSkydive.Win.Shell.Loc.T("Agent_HostedOff"),
            "no_agent" => OpenSkydive.Win.Shell.Loc.T("Agent_NoAgent"),
            _ => null,
        };
        var text = fixedText is not null
            ? string.Join(" ", new[] { fixedText }.Concat(billing is { } b ? CloudFallbackText.Credits(b, before: true) : []))
            : CloudFallbackText.Wrap(GetString(root, "text") ?? GetString(root, "answer") ?? "", ok, fallback, billing);
        var offerSignIn = billing is { } b0 && b0.TryGetProperty("refund", out var rf) && rf.ValueKind == JsonValueKind.String && rf.GetString() == "sign_in";
        return new AgentEvent.Final(run, ok, text, code, offerSignIn);
    }

    static AgentEvent.Voice DecodeVoice(JsonElement root, string? run)
    {
        byte[]? audio = null;
        if (GetString(root, "audio") is { } b64) try { audio = Convert.FromBase64String(b64); } catch { }
        var gen = root.TryGetProperty("gen", out var g) && g.TryGetInt32(out var n) ? n : 0;
        var rate = root.TryGetProperty("rate", out var r) && r.TryGetInt32(out var hz) ? hz : 24000;
        return new AgentEvent.Voice(run, gen, audio, rate, GetString(root, "text"), GetString(root, "flush"), GetString(root, "error"));
    }

    static AgentEvent.Step DecodeStep(JsonElement root, string? run)
    {
        var agent = GetString(root, "agent") ?? GetString(root, "client");
        var agentId = GetString(root, "agent_id") ?? agent ?? run;
        var action = GetString(root, "action") ?? GetString(root, "tool");
        var label = GetString(root, "label") ?? GetString(root, "description");
        return new AgentEvent.Step(run, agentId, agent, GetString(root, "app"), action, label, ParsePoint(root));
    }

    static ScreenPoint? ParsePoint(JsonElement o)
    {
        if (o.TryGetProperty("point", out var p) && p.ValueKind == JsonValueKind.Array && p.GetArrayLength() == 2)
            if (p[0].TryGetDouble(out var px) && p[1].TryGetDouble(out var py)) return new(px, py);
        if (o.TryGetProperty("x", out var x) && o.TryGetProperty("y", out var y) && x.TryGetDouble(out var vx) && y.TryGetDouble(out var vy))
            return new(vx, vy);
        if (o.TryGetProperty("target", out var target) && target.ValueKind == JsonValueKind.Object)
            return ParsePoint(target);
        if (o.TryGetProperty("window_frame", out var wf) && wf.ValueKind == JsonValueKind.Object
            && wf.TryGetProperty("x", out var fx) && wf.TryGetProperty("y", out var fy)
            && wf.TryGetProperty("width", out var fw) && wf.TryGetProperty("height", out var fh)
            && fx.TryGetDouble(out var rx) && fy.TryGetDouble(out var ry) && fw.TryGetDouble(out var rw) && fh.TryGetDouble(out var rh))
            return new(rx + rw / 2, ry + rh / 2);
        return null;
    }

    async Task<(int Status, JsonDocument Doc)> PostAsync(string path, Dictionary<string, object?> body, TimeSpan timeout)
    {
        using var cts = new CancellationTokenSource(timeout);
        var json = JsonSerializer.Serialize(body);
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        using var resp = await SharedHttp.PostAsync(new Uri(baseUri, path), content, cts.Token);
        var text = await resp.Content.ReadAsStringAsync(cts.Token);
        JsonDocument doc;
        try { doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text); }
        catch { doc = JsonDocument.Parse("{}"); }
        return ((int)resp.StatusCode, doc);
    }

    static string? GetString(JsonDocument doc, string key) => GetString(doc.RootElement, key);
    static string? GetString(JsonElement el, string key) =>
        el.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;
    static bool GetBool(JsonElement el, string key, bool fallback) =>
        el.TryGetProperty(key, out var p) && p.ValueKind is JsonValueKind.True or JsonValueKind.False ? p.GetBoolean() : fallback;
}
