using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Voice-direct (prototype, off unless config.json sets agent.voiceDirect): the voice key's microphone audio goes
/// straight to ws://127.0.0.1:&lt;port&gt;/agent/audio?ptt=1 (src/agent/audio.js, src/agent/voice-direct.js) as
/// binary frames of 16 kHz mono s16le PCM, then the text "Done". A realtime session (Doubao Seed-Realtime in mainland
/// China, Gemini Live elsewhere) hears it and runs the task itself. What comes back is for display only:
/// {type:"transcript", text, final} is the subtitle and never becomes a typed instruction (so nothing runs twice),
/// {type:"started", run_id} is the run the bar follows, {type:"error", error} and {type:"end"} end the take.
/// The same file serves both services: the service picks one by region.
/// </summary>
public sealed class LiveAudio : IDisposable
{
    readonly ClientWebSocket ws = new();
    readonly CancellationTokenSource cts = new();
    readonly SemaphoreSlim sendLock = new(1, 1);
    readonly TaskCompletionSource connected = new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly Action<string> onSubtitle, onStarted, onError;
    readonly Action onFinished;
    volatile bool finished, over;

    /// <summary>Callbacks arrive on a background thread.</summary>
    public LiveAudio(string serviceUrl, Action<string> onSubtitle, Action<string> onStarted, Action onFinished, Action<string> onError)
    {
        this.onSubtitle = onSubtitle;
        this.onStarted = onStarted;
        this.onFinished = onFinished;
        this.onError = onError;
        var b = new UriBuilder(serviceUrl) { Path = "/agent/audio", Query = "ptt=1" };
        b.Scheme = b.Scheme == "https" ? "wss" : "ws";
        ws.Options.KeepAliveInterval = TimeSpan.Zero;
        ws.Options.Proxy = null;
        _ = RunAsync(b.Uri);
    }

    /// <summary>Is voice-direct on? config.json's agent.voiceDirect (true, or {"enabled": true}).</summary>
    public static bool Enabled()
    {
        try
        {
            var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_CONFIG"); // the same file as ConfigStore and the service
            var path = !string.IsNullOrWhiteSpace(env) ? env : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "OpenSkydive", "config.json");
            if (!File.Exists(path)) return false;
            var v = JsonNode.Parse(File.ReadAllText(path))?["agent"]?["voiceDirect"];
            return v is JsonValue b && b.TryGetValue<bool>(out var on) ? on : v?["enabled"]?.GetValue<bool>() == true;
        }
        catch { return false; }
    }

    async Task RunAsync(Uri uri)
    {
        try
        {
            await ws.ConnectAsync(uri, cts.Token);
            connected.TrySetResult();
            await ReceiveLoopAsync();
        }
        catch (Exception ex)
        {
            connected.TrySetResult();
            Fail(ex.Message);
        }
    }

    /// <summary>16 kHz mono s16le PCM from <see cref="MicCapture"/>, sent as it comes once the socket is open.</summary>
    public void AppendPcm(byte[] pcm)
    {
        if (finished) return;
        _ = Task.Run(async () =>
        {
            await connected.Task;
            await sendLock.WaitAsync();
            try { if (!finished && ws.State == WebSocketState.Open) await ws.SendAsync(pcm, WebSocketMessageType.Binary, true, cts.Token); }
            catch (Exception ex) { Fail(ex.Message); }
            finally { sendLock.Release(); }
        });
    }

    /// <summary>The take ended: "Done"; the service answers {type:"end"} once the last words' subtitle is out.</summary>
    public void Finish()
    {
        _ = Task.Run(async () =>
        {
            await connected.Task;
            await sendLock.WaitAsync();
            try
            {
                if (finished) return;
                finished = true;
                if (ws.State == WebSocketState.Open) await ws.SendAsync(Encoding.UTF8.GetBytes("Done"), WebSocketMessageType.Text, true, cts.Token);
            }
            catch (Exception ex) { Fail(ex.Message); }
            finally { sendLock.Release(); }
        });
    }

    async Task ReceiveLoopAsync()
    {
        var buf = new byte[16384];
        using var msg = new MemoryStream();
        while (ws.State == WebSocketState.Open && !cts.IsCancellationRequested)
        {
            msg.SetLength(0);
            WebSocketReceiveResult r;
            do
            {
                r = await ws.ReceiveAsync(buf, cts.Token);
                if (r.MessageType == WebSocketMessageType.Close) { Over(); return; }
                msg.Write(buf, 0, r.Count);
            } while (!r.EndOfMessage);
            if (r.MessageType == WebSocketMessageType.Text) Handle(Encoding.UTF8.GetString(msg.ToArray()));
        }
    }

    void Handle(string message)
    {
        JsonElement root;
        try { root = JsonDocument.Parse(message).RootElement; } catch { return; }
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        string? Str(string key) => root.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        switch (type)
        {
            case "transcript": onSubtitle(Str("text") ?? ""); break;
            case "started": if (Str("run_id") is { Length: > 0 } id) onStarted(id); break;
            case "error":
                // A refused dispatch keeps the take (it has a code); a refused session ends it.
                if (!root.TryGetProperty("code", out _)) Fail(Str("error") ?? "error");
                break;
            case "end": Over(); break;
        }
    }

    void Over()
    {
        if (over) return;
        over = true;
        onFinished();
    }

    void Fail(string message)
    {
        if (over || cts.IsCancellationRequested) return;
        over = true;
        onError(message);
    }

    public void Dispose()
    {
        finished = true;
        over = true;
        try { cts.Cancel(); } catch { }
        try { ws.Abort(); } catch { }
        ws.Dispose();
    }
}
