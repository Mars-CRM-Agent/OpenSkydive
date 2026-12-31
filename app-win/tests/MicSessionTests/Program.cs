// The microphone opens and closes off the UI thread, one device at a time, and an ended take stays mute (MicSession.cs).
// Run: dotnet run --project app-win/tests/MicSessionTests
using System.Diagnostics;
using OpenSkydive.CommandBar;

var failed = 0;
void Check(string what, bool ok) { if (!ok) { failed++; Console.WriteLine($"FAIL {what}"); } }
bool Soon(Func<bool> done) => SpinWait.SpinUntil(done, TimeSpan.FromSeconds(5));

{
    var mic = new MicSession();
    int chunks = 0, levels = 0;
    Check("a working microphone starts", await mic.StartAsync(_ => chunks++, _ => levels++, null) is null);
    var device = MicCapture.Opened[0];
    device.Pcm!([1, 2]);
    device.Level!(0.5);
    Check("its sound arrives", chunks == 1 && levels == 1);
    mic.Stop();
    device.Pcm!([1, 2]);
    device.Level!(0.5);
    Check("nothing arrives after Stop", chunks == 1 && levels == 1);
    Check("Stop closes the device", Soon(() => MicCapture.Open == 0));
}

MicCapture.Reset();
{
    MicCapture.Driver = new(false); // the driver hangs while it opens
    var mic = new MicSession();
    int first = 0, last = 0;
    var clock = Stopwatch.StartNew();
    var one = mic.StartAsync(_ => first++, _ => { }, null);
    Check("the slow device is opening", Soon(() => MicCapture.Opened.Count == 1));
    mic.Stop();
    var two = mic.StartAsync(_ => first++, _ => { }, null); // replaced before its turn
    var three = mic.StartAsync(_ => last++, _ => { }, null);
    Check("start and stop never wait for the driver", clock.ElapsedMilliseconds < 2000 && !one.IsCompleted);
    MicCapture.Opened[0].Pcm!([1, 2]);
    Check("a take that ended while opening is mute", first == 0);
    MicCapture.Driver.Set();
    await Task.WhenAll(one, two, three);
    Check("the replaced take never opens a device", MicCapture.Opened.Count == 2);
    Check("one device at a time", MicCapture.MostOpen == 1 && MicCapture.Open == 1);
    MicCapture.Opened[1].Pcm!([1, 2]);
    Check("the newest take hears its device", last == 1 && first == 0);
    mic.Stop();
}

Soon(() => MicCapture.Open == 0);
MicCapture.Reset();
{
    var mic = new MicSession();
    await mic.StartAsync(_ => { }, _ => { }, null);
    var device = MicCapture.Opened[0];
    var retries = 0;
    device.ScheduleFallback(() => Interlocked.Increment(ref retries));
    Check("a live take may fall back to plain capture", Soon(() => retries == 1));
    mic.Stop();
    device.ScheduleFallback(() => Interlocked.Increment(ref retries));
    Check("Stop closes the device after a fallback", Soon(() => MicCapture.Open == 0));
    await mic.StartAsync(_ => { }, _ => { }, null); // runs after the late fallback on the same queue
    Check("an ended take never falls back", retries == 1);
    mic.Stop();
}

Soon(() => MicCapture.Open == 0);
MicCapture.Reset();
{
    MicCapture.Refuse = new InvalidOperationException("no driver");
    var error = await new MicSession().StartAsync(_ => { }, _ => { }, null);
    Check("a throwing driver is an error, not a crash", error?.Contains("0x") == true);
}

Console.WriteLine(failed == 0 ? "all checks passed" : $"{failed} failed");
return failed == 0 ? 0 : 1;
