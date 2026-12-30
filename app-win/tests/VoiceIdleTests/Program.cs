// Voice mode started at launch stops after 5 minutes without an accepted command (VoiceIdleClock.cs).
// Run: dotnet run --project app-win/tests/VoiceIdleTests
using OpenSkydive.CommandBar;

var failed = 0;
void Check(string what, bool ok) { if (!ok) { failed++; Console.WriteLine($"FAIL {what}"); } }
var t0 = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
DateTime At(double s) => t0.AddSeconds(s);
var five = TimeSpan.FromMinutes(5);

Check("5 minutes by default", VoiceIdleClock.Limit(null) == five);
Check("shortened for checks", VoiceIdleClock.Limit("20") == TimeSpan.FromSeconds(20));
Check("a bad value keeps the default", VoiceIdleClock.Limit("0") == five && VoiceIdleClock.Limit("x") == five);

var quiet = new VoiceIdleClock(five, t0);
Check("not before 5 minutes", !quiet.Tick(At(299), busy: false));
Check("stops at 5 minutes", quiet.Tick(At(300), busy: false));

var run = new VoiceIdleClock(five, t0);
Check("an accepted command at 4 min", !run.Tick(At(240), busy: true));
Check("a long run is never cut", !run.Tick(At(900), busy: true));
Check("5 more minutes after the run", !run.Tick(At(1199), busy: false));
Check("then it stops", run.Tick(At(1200), busy: false));

Console.WriteLine(failed == 0 ? "all checks passed" : $"{failed} failed");
return failed == 0 ? 0 : 1;
