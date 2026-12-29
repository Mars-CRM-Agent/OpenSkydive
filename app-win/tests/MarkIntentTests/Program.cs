// Checks CommandBar/MarkIntent.cs against test/fixtures/mark-intent.json, the sentences and sessions
// src/point/invoke.js and MarkIntent.swift pass, and the upgrade case: a prefs file saved by an older version
// with PointClickMarks and PointShots true marks nothing until the user asks.
//   dotnet run --project app-win/tests/MarkIntentTests -- test/fixtures/mark-intent.json
using System.Text.Json;
using OpenSkydive.CommandBar;

var root = JsonDocument.Parse(File.ReadAllText(args[0])).RootElement;
var failures = new List<string>();

foreach (var c in root.GetProperty("intent").EnumerateArray())
{
    var text = c.GetProperty("text").GetString()!;
    var want = c.GetProperty("intent").ValueKind == JsonValueKind.Null ? null : c.GetProperty("intent").GetString();
    var got = MarkIntent.KindOf(text) switch { MarkIntent.Kind.Invoke => "invoke", MarkIntent.Kind.Exit => "exit", _ => null };
    if (got != want) failures.Add($"intent of {text}: {got ?? "null"}, want {want ?? "null"}");
    if (MarkIntent.Bare(text) != c.GetProperty("bare").GetBoolean()) failures.Add($"bare {text}: {MarkIntent.Bare(text)}");
}

foreach (var s in root.GetProperty("sessions").EnumerateArray())
{
    var session = new MarkSession();
    int shots = 0;
    var cleared = false;
    var delivered = new List<bool>();
    bool words = s.GetProperty("words").GetBoolean(), clicks = s.GetProperty("clicks").GetBoolean();
    foreach (var step in s.GetProperty("steps").EnumerateArray())
    {
        if (step.TryGetProperty("heard", out var h)) { var r = session.Heard(h.GetString()!, words); if (r.Shoot) shots++; if (r.Clear) cleared = true; }
        if (step.TryGetProperty("click", out var k)) for (var i = 0; i < k.GetInt32(); i++) if (session.Click(clicks)) shots++;
        if (step.TryGetProperty("end", out var e)) { delivered.Add(session.End(e.GetString()!)); }
        if (step.TryGetProperty("stop", out _)) session.Stop();
    }
    var name = s.GetProperty("name").GetString();
    if (shots != s.GetProperty("shots").GetInt32()) failures.Add($"{name}: shots {shots}");
    var want = s.GetProperty("delivered").EnumerateArray().Select(x => x.GetBoolean()).ToList();
    if (!delivered.SequenceEqual(want)) failures.Add($"{name}: delivered [{string.Join(",", delivered)}]");
    if (session.Armed != s.GetProperty("armed").GetBoolean()) failures.Add($"{name}: armed {session.Armed}");
    if (s.TryGetProperty("cleared", out var cl) && cl.GetBoolean() && !cleared) failures.Add($"{name}: not cleared");
}

// Upgrade: an older version's saved true is turned off once (PointMarkMigration), so nothing marks before asking.
{
    var session = new MarkSession();
    var shots = 0;
    for (var i = 0; i < 10; i++) if (session.Click(enabled: false)) shots++;
    foreach (var t in new[] { "这个是什么", "这里不对", "把这个放到这里", "这个和那个", "这边" }) if (session.Heard(t, words: false).Shoot) shots++;
    if (shots != 0) failures.Add($"upgrade: {shots} shots before the user asked");
}

// A shot that answers after its take ended must be faded by the caller: Taking says which side it is on.
{
    var session = new MarkSession();
    session.Begin();
    if (!session.Taking) failures.Add("taking: false during a take");
    session.End("圈一下这里");
    if (session.Taking) failures.Add("taking: true after the take ended");
    session.Heard("这里", words: false);
    if (!session.Taking) failures.Add("taking: false while the next request is heard");
    session.Stop();
    if (session.Taking) failures.Add("taking: true after voice mode ended");
}

if (failures.Count == 0) { Console.WriteLine("ok"); return 0; }
Console.WriteLine(string.Join("\n", failures));
return 1;
