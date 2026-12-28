// Checks SpokenSounds.cs against test/fixtures/spoken-sounds.json. Built and run by test/spoken-sounds.test.js on Windows.
using System.Text.Json;
using OpenSkydive.CommandBar;

using var fixture = JsonDocument.Parse(File.ReadAllText(args[0]));
var step = fixture.RootElement.GetProperty("step_ms").GetDouble();
var failed = 0;
foreach (var c in fixture.RootElement.GetProperty("cases").EnumerateArray())
{
    var sounds = new SpokenSounds();
    var now = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    foreach (var level in c.GetProperty("levels").EnumerateArray()) { now = now.AddMilliseconds(step); sounds.Hear(level.GetDouble(), now); }
    string got = JsonSerializer.Serialize(sounds.Ago(now)), want = JsonSerializer.Serialize(c.GetProperty("spans"));
    if (got != want.Replace(" ", "")) { Console.WriteLine($"FAIL {c.GetProperty("name")}: {got}, want {want}"); failed++; }
    if (sounds.Ago(now.AddSeconds(SpokenSounds.Keep + 5)).Length > 0) { Console.WriteLine($"FAIL {c.GetProperty("name")}: old sound is still told"); failed++; }
}
if (failed == 0) Console.WriteLine("ok");
return failed;
