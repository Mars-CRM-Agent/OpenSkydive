# A simulated room for the Windows echo bench, for a PC with no speaker or microphone in a room: the default output
# (what the app plays, and the echo cancellation's reference) is captured by WASAPI loopback, delayed, attenuated,
# given a little reverberation (and optionally a slow clock wobble or soft clipping), and played into "CABLE Input"
# (VB-Audio Virtual Cable). The app listens on "CABLE Output"; the user's words are played into CABLE Input on their
# own (host-win.js), so they are never part of the reference. Silence is kept playing on the default output so the
# loopback never stops between lines.
#   room-win.ps1 -Mode run -DelayMs 120 -EchoDb -12 [-Reverb 0.3] [-WobbleMs 0] [-Clip 0]   (until stdin closes)
#   room-win.ps1 -Mode defaults                      prints the default output and input ids
#   room-win.ps1 -Mode set-input -Id <endpoint id>   makes it the default input (console and communications)
#   room-win.ps1 -Mode record -Seconds 8 -Out <wav>  records the default input (prints "recording" once it runs)
param([string]$Mode = "run", [double]$DelayMs = 120, [double]$EchoDb = -12, [double]$Reverb = 0.3, [double]$WobbleMs = 0,
      [double]$Clip = 0, [string]$Id = "", [double]$Seconds = 8, [string]$Out = "")
$src = @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Threading;
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IMMEnum { int EnumAudioEndpoints(int f, int m, out IntPtr c); int GetDefaultAudioEndpoint(int f, int r, out IMMDev d); int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDev d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IMMDev { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); int OpenPropertyStore(int a, out IntPtr s); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); }
[Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IAC { int Initialize(int share, uint flags, long dur, long per, IntPtr fmt, IntPtr sess); int GetBufferSize(out uint n); int GetStreamLatency(out long l); int GetCurrentPadding(out uint p); int IsFormatSupported(int s, IntPtr f, out IntPtr c); int GetMixFormat(out IntPtr f); int GetDevicePeriod(out long d, out long m); int Start(); int Stop(); int Reset(); int SetEventHandle(IntPtr h); int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ICap { int GetBuffer(out IntPtr d, out uint n, out uint flags, out long pos, out long qpc); int ReleaseBuffer(uint n); int GetNextPacketSize(out uint n); }
[Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IRen { int GetBuffer(uint n, out IntPtr d); int ReleaseBuffer(uint n, uint flags); }
[Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IPolicyConfig { int A(); int B(); int C(); int D(); int E(); int F(); int G(); int H(); int I(); int J(); int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] public class MMDE {}
[ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] public class PolicyClient {}
public static class Room {
  static readonly Guid IIDAC = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), IIDCAP = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), IIDREN = new Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2");
  static IMMEnum En() { return (IMMEnum)new MMDE(); }
  static IMMDev Default(int flow) { IMMDev d; Marshal.ThrowExceptionForHR(En().GetDefaultAudioEndpoint(flow, 0, out d)); return d; }
  static IAC Client(IMMDev d) { object o; var g = IIDAC; Marshal.ThrowExceptionForHR(d.Activate(ref g, 23, IntPtr.Zero, out o)); return (IAC)o; }
  static object Svc(IAC c, Guid g) { object o; Marshal.ThrowExceptionForHR(c.GetService(ref g, out o)); return o; }
  public static string Defaults() { string a, b; Default(0).GetId(out a); Default(1).GetId(out b); return a + "\n" + b; }
  public static void SetInput(string id) { var p = (IPolicyConfig)new PolicyClient(); for (int r = 0; r < 3; r++) Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(id, r)); }
  static int Channels(IntPtr f) { return Marshal.ReadInt16(f, 2); }
  static int Rate(IntPtr f) { return Marshal.ReadInt32(f, 4); }
  static bool IsFloat(IntPtr f) { int tag = (ushort)Marshal.ReadInt16(f, 0); int bits = Marshal.ReadInt16(f, 14); return tag == 3 || (tag == 0xFFFE && bits == 32 && Marshal.ReadInt32(f, 24) == 3); }
  public static volatile bool Stop;

  /// Loopback of the default output -> room -> the render endpoint with id `cable`.
  public static string Run(string cable, double delayMs, double echoDb, double reverb, double wobbleMs, double clip) {
    var outDev = Default(0); IMMDev cab; Marshal.ThrowExceptionForHR(En().GetDevice(cable, out cab));
    var keep = Client(outDev); IntPtr fmt; keep.GetMixFormat(out fmt);
    int ch = Channels(fmt), rate = Rate(fmt); if (!IsFloat(fmt)) return "error: the default output's mix format is not float";
    Marshal.ThrowExceptionForHR(keep.Initialize(0, 0, 2000000, 0, fmt, IntPtr.Zero)); var keepR = (IRen)Svc(keep, IIDREN); uint keepN; keep.GetBufferSize(out keepN);
    var loop = Client(outDev); Marshal.ThrowExceptionForHR(loop.Initialize(0, 0x00020000, 2000000, 0, fmt, IntPtr.Zero)); var cap = (ICap)Svc(loop, IIDCAP);
    var ren = Client(cab); Marshal.ThrowExceptionForHR(ren.Initialize(0, 0x80000000 | 0x08000000, 2000000, 0, fmt, IntPtr.Zero)); var renR = (IRen)Svc(ren, IIDREN); uint renN; ren.GetBufferSize(out renN);
    var watch = new Thread(() => { try { Console.In.ReadToEnd(); } catch { } Stop = true; }); watch.IsBackground = true; watch.Start(); // until stdin closes
    keep.Start(); loop.Start(); ren.Start();
    double gain = Math.Pow(10, echoDb / 20); int size = rate * 2; var line = new float[size]; long w = 0;
    int[] taps = { (int)(0.023 * rate), (int)(0.041 * rate), (int)(0.067 * rate), (int)(0.097 * rate) }; double[] tg = { 0.5, 0.35, 0.25, 0.15 };
    var comb = new float[(int)(0.053 * rate)]; int ci = 0; long frames = 0, dropped = 0;
    double baseDelay = delayMs * rate / 1000.0, target = 0.04 * rate;
    while (!Stop) {
      uint pad; keep.GetCurrentPadding(out pad); uint free = keepN - pad; if (free > 0) { IntPtr z; if (keepR.GetBuffer(free, out z) == 0) keepR.ReleaseBuffer(free, 2); }
      uint pk; cap.GetNextPacketSize(out pk);
      while (pk > 0) {
        IntPtr d; uint n, flags; long p1, p2; cap.GetBuffer(out d, out n, out flags, out p1, out p2);
        var inb = new float[n * ch]; if ((flags & 2) == 0) Marshal.Copy(d, inb, 0, inb.Length); cap.ReleaseBuffer(n);
        var outb = new float[n * ch];
        for (int i = 0; i < n; i++) {
          float m = 0; for (int c = 0; c < ch; c++) m += inb[i * ch + c]; m /= ch;
          line[w % size] = m;
          double dl = baseDelay + (wobbleMs > 0 ? wobbleMs * rate / 1000.0 * Math.Sin(2 * Math.PI * frames / (rate * 7.0)) : 0);
          double pos = w - dl; long ip = (long)Math.Floor(pos); double fr = pos - ip;
          double y = ip < 1 ? 0 : line[ip % size] * (1 - fr) + line[(ip + 1) % size] * fr;
          for (int t = 0; t < 4; t++) { long q = ip - taps[t]; if (q > 0) y += reverb * tg[t] * line[q % size]; }
          double cy = comb[ci]; comb[ci] = (float)(y * reverb * 0.3 + cy * 0.45); ci = (ci + 1) % comb.Length; y += cy;
          y *= gain; if (clip > 0) y = Math.Tanh(y * clip) / Math.Tanh(clip);
          for (int c = 0; c < ch; c++) outb[i * ch + c] = (float)y;
          w++; frames++;
        }
        uint rp; ren.GetCurrentPadding(out rp); uint room = renN - rp; uint put = Math.Min(room, n);
        if (rp > target * 3 && put > 0) put--; // the cable's clock runs slower: drop a frame now and then
        if (put > 0) { IntPtr rb; if (renR.GetBuffer(put, out rb) == 0) { Marshal.Copy(outb, 0, rb, (int)put * ch); renR.ReleaseBuffer(put, 0); } }
        dropped += n - put;
        cap.GetNextPacketSize(out pk);
      }
      Thread.Sleep(5);
    }
    keep.Stop(); loop.Stop(); ren.Stop();
    return "room ran " + (frames / (double)rate).ToString("F1") + " s at " + rate + " Hz, " + ch + " ch, dropped " + dropped + " frames";
  }

  /// Records the default input for `seconds` to a 16-bit WAV (mono, its own rate).
  public static string Record(double seconds, string file) {
    var c = Client(Default(1)); IntPtr fmt; c.GetMixFormat(out fmt); int ch = Channels(fmt), rate = Rate(fmt); bool fl = IsFloat(fmt);
    Marshal.ThrowExceptionForHR(c.Initialize(0, 0, 2000000, 0, fmt, IntPtr.Zero)); var cap = (ICap)Svc(c, IIDCAP); c.Start(); Console.Out.WriteLine("recording"); Console.Out.Flush(); // the caller starts playing on this line
    var ms = new MemoryStream(); var bw = new BinaryWriter(ms); var t0 = DateTime.UtcNow;
    while ((DateTime.UtcNow - t0).TotalSeconds < seconds) {
      uint pk; cap.GetNextPacketSize(out pk);
      while (pk > 0) { IntPtr d; uint n, flags; long a, b; cap.GetBuffer(out d, out n, out flags, out a, out b);
        if (fl) { var f = new float[n * ch]; if ((flags & 2) == 0) Marshal.Copy(d, f, 0, f.Length); for (int i = 0; i < n; i++) { float m = 0; for (int k = 0; k < ch; k++) m += f[i * ch + k]; bw.Write((short)Math.Max(-32768, Math.Min(32767, m / ch * 32767))); } }
        else { var s = new short[n * ch]; if ((flags & 2) == 0) Marshal.Copy(d, s, 0, s.Length); for (int i = 0; i < n; i++) bw.Write(s[i * ch]); }
        cap.ReleaseBuffer(n); cap.GetNextPacketSize(out pk); }
      Thread.Sleep(10);
    }
    c.Stop(); var data = ms.ToArray();
    using (var o = new BinaryWriter(File.Create(file))) { o.Write("RIFF".ToCharArray()); o.Write(36 + data.Length); o.Write("WAVEfmt ".ToCharArray()); o.Write(16); o.Write((short)1); o.Write((short)1); o.Write(rate); o.Write(rate * 2); o.Write((short)2); o.Write((short)16); o.Write("data".ToCharArray()); o.Write(data.Length); o.Write(data); }
    return "recorded " + (data.Length / 2.0 / rate).ToString("F1") + " s at " + rate + " Hz to " + file;
  }
}
"@
Add-Type -TypeDefinition $src
function EndpointId([int]$flow, [string]$part) {
  $root = if ($flow -eq 0) { "Render" } else { "Capture" }
  foreach ($k in Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\$root") {
    $p = Get-ItemProperty "$($k.PSPath)\Properties" -ErrorAction SilentlyContinue
    $name = $p.'{a45c254e-df1c-4efd-8020-67d146a850e0},2'; $state = (Get-ItemProperty $k.PSPath).DeviceState
    if ($name -like "*$part*" -and $state -eq 1) { return "{0.0.$flow.00000000}.$($k.PSChildName)" }
  }
  throw "no active endpoint named *$part*"
}
switch ($Mode) {
  "defaults" { [Room]::Defaults() }
  "set-input" { [Room]::SetInput($(if ($Id) { $Id } else { EndpointId 1 "CABLE Output" })); "default input now $([Room]::Defaults().Split("`n")[1])" }
  "record" { [Room]::Record($Seconds, $Out) }
  "run" {
    $cable = EndpointId 0 "CABLE Input"
    "room: delay $DelayMs ms, echo $EchoDb dB, reverb $Reverb, wobble $WobbleMs ms, clip $Clip -> $cable"
    [Room]::Run($cable, $DelayMs, $EchoDb, $Reverb, $WobbleMs, $Clip)
  }
}
