// A refused Doubao handshake shows a localized sentence, not the raw WebSocket error (issue #196).
// A fake server on 127.0.0.1 answers the upgrade with 401, 403 or 500; no real key and no network.
// Run: dotnet run --project app-win/tests/DoubaoHandshakeTests
using System.Net;
using System.Net.Sockets;
using System.Text;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;

static void Assert(bool cond, string msg)
{
    if (!cond) throw new Exception($"FAIL: {msg}");
}

// Answers one WebSocket upgrade with `status` and reports whether the request carried an API key header.
static (Uri Url, Task<bool> SawKey) FakeServer(int status)
{
    var listener = new TcpListener(IPAddress.Loopback, 0);
    listener.Start();
    var port = ((IPEndPoint)listener.LocalEndpoint).Port;
    var saw = Task.Run(async () =>
    {
        using var client = await listener.AcceptTcpClientAsync();
        var stream = client.GetStream();
        var buf = new byte[8192];
        var head = new StringBuilder();
        while (!head.ToString().Contains("\r\n\r\n"))
        {
            var n = await stream.ReadAsync(buf);
            if (n == 0) break;
            head.Append(Encoding.ASCII.GetString(buf, 0, n));
        }
        var reason = status switch { 401 => "Unauthorized", 403 => "Forbidden", _ => "Internal Server Error" };
        var reply = Encoding.ASCII.GetBytes($"HTTP/1.1 {status} {reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        await stream.WriteAsync(reply);
        listener.Stop();
        return head.ToString().Contains("X-Api-Key:", StringComparison.OrdinalIgnoreCase);
    });
    return (new Uri($"ws://127.0.0.1:{port}/api/v3/sauc/bigmodel_async"), saw);
}

static string ErrorFor(int status)
{
    var (url, sawKey) = FakeServer(status);
    var done = new TaskCompletionSource<string>();
    using var asr = new DoubaoAsr(new DoubaoAsr.Credentials("", "fake-not-a-key"), [], _ => { }, _ => { }, () => { },
        e => done.TrySetResult(e), url);
    Assert(done.Task.Wait(TimeSpan.FromSeconds(10)), $"{status}: an error within 10 s");
    Assert(sawKey.Wait(TimeSpan.FromSeconds(5)) && sawKey.Result, $"{status}: the handshake sent X-Api-Key");
    return done.Task.Result;
}

var checks = 0;

// 1. Only ws:// on this machine may replace the endpoint.
Assert(DoubaoAsr.LocalEndpoint("ws://127.0.0.1:9/x") is not null, "loopback ws accepted");
Assert(DoubaoAsr.LocalEndpoint("ws://localhost:9/x") is not null, "localhost ws accepted");
Assert(DoubaoAsr.LocalEndpoint("wss://openspeech.bytedance.com/api") is null, "remote wss refused");
Assert(DoubaoAsr.LocalEndpoint("ws://10.0.0.2:9/x") is null, "LAN host refused");
Assert(DoubaoAsr.LocalEndpoint("") is null && DoubaoAsr.LocalEndpoint(null) is null, "empty refused");
checks++;

// 2. 401 and 403 read as two different sentences in each interface language; other statuses keep the raw error.
var expected = new Dictionary<string, (string Rejected, string Inactive)>
{
    ["en-US"] = ("Doubao didn't accept the key", "Doubao accepted the key"),
    ["zh-Hans"] = ("豆包没有接受密钥", "豆包密钥有效"),
    ["zh-Hant"] = ("豆包未接受金鑰", "豆包金鑰有效"),
};
foreach (var (lang, want) in expected)
{
    Loc.Use(lang);
    var e401 = ErrorFor(401);
    var e403 = ErrorFor(403);
    Assert(e401.StartsWith(want.Rejected), $"{lang} 401 reads \"{want.Rejected}…\", got \"{e401}\"");
    Assert(e403.StartsWith(want.Inactive), $"{lang} 403 reads \"{want.Inactive}…\", got \"{e403}\"");
    Assert(e401.Contains("API Key") && e401.Contains("App ID") && e401.Contains("Access Token"), $"{lang} 401 names both consoles' fields");
    Assert(e403.Contains(lang == "en-US" ? "streaming ASR 2.0 (hourly)" : "豆包流式语音识别模型2.0 小时版"), $"{lang} 403 names the model");
    Assert(e401.Contains("Mars") && e403.Contains("Mars"), $"{lang}: both offer Mars Voice");
    Assert(!e401.Contains("status code") && !e403.Contains("status code"), $"{lang}: no raw WebSocket error");
    Assert(!e401.Contains("fake-not-a-key") && !e403.Contains("fake-not-a-key"), $"{lang}: the key never shows");
    Console.WriteLine($"{lang} 401: {e401}");
    Console.WriteLine($"{lang} 403: {e403}");
    checks++;
}
var e500 = ErrorFor(500);
Assert(e500.StartsWith("Doubao: ") && e500.Contains("500"), $"500 keeps the raw error, got \"{e500}\"");
checks++;

Console.WriteLine($"OK: {checks} checks passed");

namespace OpenSkydive.Win.Shell
{
    /// <summary>Stand-in for the app's Loc: the same Strings/&lt;lang&gt;/Resources.resw tables, English as fallback.</summary>
    public static class Loc
    {
        static Dictionary<string, string> active = new(), fallback = new();

        public static void Use(string lang)
        {
            fallback = Load("en-US");
            active = lang == "en-US" ? fallback : Load(lang);
        }

        public static string T(string key) =>
            active.TryGetValue(key, out var v) ? v : fallback.TryGetValue(key, out var f) ? f : key;

        static Dictionary<string, string> Load(string lang)
        {
            var doc = System.Xml.Linq.XDocument.Load(Path.Combine(AppContext.BaseDirectory, "Strings", lang, "Resources.resw"));
            return doc.Root!.Elements("data").ToDictionary(d => d.Attribute("name")!.Value, d => d.Element("value")!.Value);
        }
    }
}
