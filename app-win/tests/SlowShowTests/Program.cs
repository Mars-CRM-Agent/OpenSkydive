// Which slow first frames count as another slow show (SlowShowCount.cs). Run: dotnet run --project app-win/tests/SlowShowTests
using OpenSkydive.CommandBar;

var failed = 0;
void Check(string name, bool got, bool want) { if (got == want) return; failed++; Console.WriteLine($"FAIL {name}: got {got}, want {want}"); }

var c = new SlowShowCount(2);
Check("bar and card together, bar first", c.Slow(0, 332), false);
Check("the card of that show is not a second one", c.Slow(5, 412), false);
Check("the next slow show turns it off", c.Slow(5000, 5300), true);

c = new SlowShowCount(2);
Check("three windows of one show", c.Slow(0, 300) | c.Slow(10, 310) | c.Slow(20, 500), false);

c = new SlowShowCount(2);
Check("one slow show", c.Slow(0, 300), false);
c.Fast();
Check("a quick show in between starts over", c.Slow(2000, 2300), false);
Check("then two in a row", c.Slow(4000, 4300), true);

c = new SlowShowCount(2);
Check("a card opened later over a slow bar", c.Slow(0, 300), false);
Check("is a show of its own", c.Slow(300, 600), true);

if (failed > 0) return 1;
Console.WriteLine("SlowShowTests: all passed");
return 0;
