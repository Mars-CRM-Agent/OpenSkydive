// The app starts its own service at once when nobody listens on the port (Shell/ServiceLocate.cs).
// Run: dotnet run --project app-win/tests/ServiceLocateTests
using OpenSkydive.Win.Shell;

var failed = 0;
void Check(string what, bool ok) { if (!ok) { failed++; Console.WriteLine($"FAIL {what}"); } }

// free: whether the port is free at each try; answerAt: the try at which the service answers.
async Task<(string? Health, int Waits, int Probes)> Run(Func<int, bool> free, int answerAt = -1)
{
    var (at, waits, probes) = (-1, 0, 0);
    var health = await ServiceLocate.FindAsync<string>(
        () => { probes++; return Task.FromResult(at == answerAt ? "up" : null); },
        () => { at++; return free(at); },
        () => { waits++; return Task.CompletedTask; });
    return (health, waits, probes);
}

var none = await Run(_ => true);
Check("nobody listens: own service after one wait, no probe", none is { Health: null, Waits: 1, Probes: 0 });
var up = await Run(_ => false, answerAt: 0);
Check("a running service is used at once", up is { Health: "up", Waits: 0, Probes: 1 });
var back = await Run(i => i == 0, answerAt: 2);
Check("a service back after one free look is used", back is { Health: "up", Probes: 2 });
var slow = await Run(_ => false, answerAt: 9);
Check("a held port that answers late still gets ten tries", slow is { Health: "up", Probes: 10 });
var held = await Run(_ => false);
Check("a held port that never answers ends after ten tries", held is { Health: null, Probes: 10 });

// Exponential back-off and single-flight retry scheduling (ServiceBackoff.cs)
var backoff = new ServiceBackoff();
var expected = new[] { 2.0, 4.0, 8.0, 16.0, 32.0, 60.0, 60.0 };
for (var i = 0; i < expected.Length; i++)
{
    backoff.MarkSpawned();
    var (delay, tok) = backoff.NextExitDelay(exitCode: 1);
    Check($"crash #{i + 1} backs off {expected[i]}s (got {delay}s)", delay == expected[i]);
    Check($"crash #{i + 1} marks retry scheduled", backoff.RetryScheduled && backoff.RetryActive);
    Check($"crash #{i + 1} begins retry once and keeps RetryActive during probe", backoff.BeginRetry(tok) && !backoff.BeginRetry(tok) && !backoff.RetryScheduled && backoff.RetryActive);
    backoff.EndRetry(tok);
    Check($"crash #{i + 1} clears RetryActive on EndRetry", !backoff.RetryActive);
}

// A clean exit before becoming healthy still backs off instead of tight 0.3s looping
backoff.Reset();
backoff.MarkSpawned();
var (unhealthyZero, _) = backoff.NextExitDelay(exitCode: 0);
Check("exit 0 before healthy uses back-off", unhealthyZero == ServiceBackoff.InitialDelaySec);

// A clean exit after becoming healthy restarts quickly (0.3s) and resets back-off
backoff.MarkSpawned();
backoff.MarkHealthy();
var (healthyZero, healthyTok) = backoff.NextExitDelay(exitCode: 0);
Check("exit 0 after healthy uses 0.3s clean restart", healthyZero == ServiceBackoff.CleanRestartDelaySec);

// Stale token invalidated by manual Reset or new MarkSpawned
backoff.Reset();
Check("stale retry token is rejected after Reset", !backoff.Consume(healthyTok) && !backoff.RetryScheduled);

// Traditional Chinese speech script conversion (CommandBar/SpeechScript.cs)
Check("zh-Hant UI + auto speech prefers Traditional", OpenSkydive.CommandBar.SpeechScript.PrefersTraditional("zh-Hant", ""));
Check("zh-Hant UI + zh-CN speech keeps Simplified", !OpenSkydive.CommandBar.SpeechScript.PrefersTraditional("zh-Hant", "zh-CN"));
Check("zh-Hans UI keeps Simplified", !OpenSkydive.CommandBar.SpeechScript.PrefersTraditional("zh-Hans", ""));
var trad = OpenSkydive.CommandBar.SpeechScript.Normalize("请帮我计算：一百二十三加四百五十六等于多少？", "zh-Hant", "");
Check($"zh-Hant speech normalization converts all chars including 于->於 (got {trad})", trad == "請幫我計算：一百二十三加四百五十六等於多少？");

Console.WriteLine(failed == 0 ? "all checks passed" : $"{failed} failed");
return failed == 0 ? 0 : 1;
