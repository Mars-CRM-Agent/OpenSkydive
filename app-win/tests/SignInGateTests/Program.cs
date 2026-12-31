// A sign-in reads the service status before it opens the browser (Shell/SignInGate.cs).
// Run: dotnet run --project app-win/tests/SignInGateTests
using OpenSkydive.Win.Shell;

var failed = 0;
void Check(string what, bool ok) { if (!ok) { failed++; Console.WriteLine($"FAIL {what}"); } }

var yes = await SignInGate.SignedIn(() => Task.FromResult(new Status(true)), s => s.SignedIn);
Check("signed in: the status is adopted", yes is { SignedIn: true });
var no = await SignInGate.SignedIn(() => Task.FromResult(new Status(false)), s => s.SignedIn);
Check("signed out: the browser sign-in goes ahead", no is null);
var down = await SignInGate.SignedIn<Status>(() => throw new HttpRequestException("refused"), s => s.SignedIn);
Check("service not answering: the browser sign-in goes ahead", down is null);
var late = await SignInGate.SignedIn<Status>(async () => { await Task.Yield(); throw new TaskCanceledException(); }, s => s.SignedIn);
Check("a timed-out read: the browser sign-in goes ahead", late is null);

Console.WriteLine(failed == 0 ? "all checks passed" : $"{failed} failed");
return failed == 0 ? 0 : 1;

sealed record Status(bool SignedIn);
