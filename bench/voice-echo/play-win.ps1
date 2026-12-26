# Resident WAV player for host-win.js: reads "play<TAB>file<TAB>device name part<TAB>gain" lines on stdin, plays the
# 16-bit PCM WAV on the first waveOut device whose name holds that part, and answers "ok" or "error ..." when done.
$src = @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Threading;
public static class WavPlayer {
  [StructLayout(LayoutKind.Sequential)] struct WF { public ushort tag, ch; public uint sps, abps; public ushort align, bits, cb; }
  [StructLayout(LayoutKind.Sequential)] struct WH { public IntPtr data; public uint len, rec; public IntPtr user; public uint flags, loops; public IntPtr next, res; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct CAPS { public ushort mid, pid; public uint ver; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public uint formats; public ushort ch, res; public uint support; }
  [DllImport("winmm.dll")] static extern uint waveOutGetNumDevs();
  [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint waveOutGetDevCapsW(IntPtr id, ref CAPS caps, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutOpen(out IntPtr h, IntPtr id, ref WF fmt, IntPtr cb, IntPtr inst, uint flags);
  [DllImport("winmm.dll")] static extern uint waveOutPrepareHeader(IntPtr h, IntPtr hdr, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutUnprepareHeader(IntPtr h, IntPtr hdr, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutWrite(IntPtr h, IntPtr hdr, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutClose(IntPtr h);
  public static string Play(string file, string device, double gain) {
    int id = -1;
    for (uint i = 0; i < waveOutGetNumDevs(); i++) { var c = new CAPS(); if (waveOutGetDevCapsW((IntPtr)i, ref c, (uint)Marshal.SizeOf(typeof(CAPS))) == 0 && c.name.IndexOf(device, StringComparison.OrdinalIgnoreCase) >= 0) { id = (int)i; break; } }
    if (id < 0) return "error no device " + device;
    var b = File.ReadAllBytes(file);
    int p = 12; WF f = new WF(); int dataAt = -1, dataLen = 0;
    while (p + 8 <= b.Length) { var tag = System.Text.Encoding.ASCII.GetString(b, p, 4); int n = BitConverter.ToInt32(b, p + 4);
      if (tag == "fmt ") { f.tag = 1; f.ch = BitConverter.ToUInt16(b, p + 10); f.sps = BitConverter.ToUInt32(b, p + 12); f.bits = BitConverter.ToUInt16(b, p + 22); }
      if (tag == "data") { dataAt = p + 8; dataLen = Math.Min(n, b.Length - dataAt); break; }
      p += 8 + n + (n & 1); }
    if (dataAt < 0 || f.bits != 16) return "error not 16-bit PCM";
    f.align = (ushort)(f.ch * 2); f.abps = f.sps * f.align;
    var pcm = new byte[dataLen]; Buffer.BlockCopy(b, dataAt, pcm, 0, dataLen);
    for (int i = 0; i + 1 < pcm.Length; i += 2) { int s = (int)(BitConverter.ToInt16(pcm, i) * gain); s = Math.Max(-32768, Math.Min(32767, s)); pcm[i] = (byte)s; pcm[i + 1] = (byte)(s >> 8); }
    IntPtr h; if (waveOutOpen(out h, (IntPtr)id, ref f, IntPtr.Zero, IntPtr.Zero, 0) != 0) return "error open";
    var pin = GCHandle.Alloc(pcm, GCHandleType.Pinned);
    var hdr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WH)));
    Marshal.StructureToPtr(new WH { data = pin.AddrOfPinnedObject(), len = (uint)pcm.Length }, hdr, false);
    uint size = (uint)Marshal.SizeOf(typeof(WH));
    waveOutPrepareHeader(h, hdr, size); waveOutWrite(h, hdr, size);
    while ((((WH)Marshal.PtrToStructure(hdr, typeof(WH))).flags & 1) == 0) Thread.Sleep(10);
    waveOutUnprepareHeader(h, hdr, size); waveOutClose(h); Marshal.FreeHGlobal(hdr); pin.Free();
    return "ok";
  }
}
"@
Add-Type -TypeDefinition $src
[Console]::Out.WriteLine("ready"); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $f = $line -split "`t"
  try { $r = [WavPlayer]::Play($f[1], $f[2], [double]$f[3]) } catch { $r = "error $($_.Exception.Message)" }
  [Console]::Out.WriteLine($r); [Console]::Out.Flush()
}
