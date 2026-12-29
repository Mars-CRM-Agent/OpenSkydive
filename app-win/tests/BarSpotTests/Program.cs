// Where a move of the command bar lands (BarSpot.cs). Run: dotnet run --project app-win/tests/BarSpotTests
using OpenSkydive.CommandBar;

var failed = 0;
void Check(string what, object? got, object? want)
{
    if (Equals(got, want)) return;
    failed++;
    Console.WriteLine($"FAIL {what}: got {got}, want {want}");
}

var main = (Left: 0, Top: 0, Right: 2560, Bottom: 1392);      // 100 %, taskbar at the bottom
var second = (Left: -3840, Top: -200, Right: 0, Bottom: 1880); // 200 %, left of the main monitor
(int, int) At(string to, (int, int, int, int) work, double dip) => BarMove.Place(to)!.Value.Corner(-3000, 300, (int)(600 * dip), (int)(136 * dip), work, dip);

Check("default", At("default", main, 1), (980, 24));
Check("top left", At("top_left", main, 1), (0, 0));
Check("bottom right", At("bottom_right", main, 1), (1960, 1256));
Check("middle", At("middle", main, 1), (980, 628));
Check("default at 200 %", At("default", second, 2), (-2520, -152));
Check("bottom right at 200 %", At("bottom_right", second, 2), (-1200, 1608));
Check("left keeps the height", At("left", second, 2), (-3840, 300));
Check("right keeps the height", At("right", second, 2), (-1200, 300));
Check("down two steps", BarMove.Nudge("down:2")!.Value.Corner(100, 100, 600, 136, main, 1.5), (100, 280));
Check("one step by default", BarMove.Nudge("right")!.Value.Corner(100, 100, 600, 136, main, 1), (160, 100));
Check("a nudge stops at the edge", BarMove.Nudge("up:10")!.Value.Corner(100, 100, 600, 136, main, 1), (100, 0));
Check("a nudge stays on its monitor", BarMove.Nudge("right:10")!.Value.Corner(-1300, 0, 1200, 272, second, 2), (-1200, 0));
Check("a small screen shows the top left", BarMove.Clamped(50, 50, 1200, 272, (0, 0, 1000, 200)), (0, 0));
foreach (var place in BarMove.Places)
    foreach (var (work, dip) in new[] { (main, 1.0), (main, 2.5), (second, 2.0) })
    {
        int w = (int)(600 * dip * 1.6), h = (int)(136 * dip * 1.6);
        var (x, y) = BarMove.Place(place)!.Value.Corner(9000, -9000, w, h, work, dip);
        Check($"{place} is whole at {dip}", x >= work.Left && y >= work.Top && x + w <= work.Right && y + h <= work.Bottom, true);
    }
foreach (var bad in new[] { "down:0", "down:11", "down:x", "down:-1", "down:1:2", "sideways", "" }) Check($"nudge {bad}", BarMove.Nudge(bad), null);
Check("unknown place", BarMove.Place("moon"), null);
Console.WriteLine(failed == 0 ? "BarSpot: all checks passed" : $"BarSpot: {failed} failed");
return failed == 0 ? 0 : 1;
