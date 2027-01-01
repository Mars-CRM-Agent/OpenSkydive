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

Console.WriteLine(failed == 0 ? "all checks passed" : $"{failed} failed");
return failed == 0 ? 0 : 1;
