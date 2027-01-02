// Settings > Connected agents: a run the user stopped is counted apart from a run that ended in an error.
using OpenSkydive.Win.Shell;

const string T = "2027-01-02T10:00:0";
var log = string.Join("\r\n",
    $"{T}0.000Z 1 agent r1 status running", $"{T}1.000Z 1 agent r1 status done",
    $"{T}2.000Z 1 agent r2 status running", $"{T}3.000Z 1 agent r2 status stopped Stopped.",
    $"{T}4.000Z 1 agent r3 status running", $"{T}5.000Z 1 agent r3 status error boom",
    $"{T}6.000Z 1 agent r4 status stopped Stopped.",
    $"{T}7.000Z 1 cursor act Notes ok=false 12ms");

var agents = ConnectedAgentsStore.Parse(log);
var runs = agents.Single(a => a.Unit == "runs");
var calls = agents.Single(a => a.Client == "cursor");
var got = (runs.Calls, runs.Stopped, runs.Failures, calls.Calls, calls.Stopped, calls.Failures);
if (got != (4, 2, 1, 1, 0, 1)) { Console.WriteLine($"FAIL {got}"); return 1; }
Console.WriteLine("ok");
return 0;

namespace OpenSkydive.Win.Shell
{
    // Stand-ins for the app's string table and preferences.
    static class Loc { public static string T(string key) => key; }
    static class AppPrefs { public static string StateDir => Path.GetTempPath(); }
}
