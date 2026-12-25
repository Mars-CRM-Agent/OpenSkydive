// Resident PowerShell process for what the service asks of the Windows desktop between tool calls: every app
// window (minimized ones and those on another virtual desktop included), which one is in front, and bringing one
// forward. A PowerShell start plus Add-Type costs about a second; here it is paid once, when the service warms up.
// One request per line on stdin, one JSON line back, in order: "list", "raise <hwnd>", "windows" (every visible one,
// overlays included) and "shot <width> <rects>" (screen-picture.js; painted and encoded in memory, no file).
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CS = `using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public class OsdWin { public long id; public uint pid; public string title; public string aumid; public bool min; public bool cloaked; public int x, y, width, height, ex; }
public static class OsdApps {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PKEY { public Guid f; public uint p; }
  [StructLayout(LayoutKind.Sequential)] struct PV { public ushort vt; ushort a, b, c; public IntPtr p; public IntPtr q; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IStore { int GetCount(out uint n); int GetAt(uint i, out PKEY k); [PreserveSig] int GetValue(ref PKEY k, out PV v); int SetValue(ref PKEY k, ref PV v); int Commit(); }
  [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr h, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IStore s);
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PV v);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int r, int s);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int Frame(IntPtr h, int a, out R r, int s);
  static string Aumid(IntPtr h) {
    IStore s; Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
    try {
      if (SHGetPropertyStoreForWindow(h, ref iid, out s) != 0 || s == null) return "";
      PKEY k = new PKEY(); k.f = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"); k.p = 5; PV v;
      if (s.GetValue(ref k, out v) != 0) return ""; string r = v.vt == 31 ? Marshal.PtrToStringUni(v.p) : ""; PropVariantClear(ref v); Marshal.ReleaseComObject(s); return r ?? "";
    } catch { return ""; }
  }
  // Top-level app windows, front first: titled, not owned, not a tool window. cloaked 2 is another virtual desktop
  // (or a suspended Store app); 1 is a window its own app hides.
  public static OsdWin[] List() {
    List<OsdWin> l = new List<OsdWin>();
    EnumWindows(delegate(IntPtr h, IntPtr x) {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero || (GetWindowLong(h, -20) & 0x80) != 0) return true;
      StringBuilder t = new StringBuilder(256); GetWindowText(h, t, 256); if (t.Length == 0) return true;
      int c = 0; DwmGetWindowAttribute(h, 14, out c, 4); if (c == 1) return true;
      R r; Frame(h, 9, out r, 16); OsdWin w = new OsdWin(); uint pid; GetWindowThreadProcessId(h, out pid);
      w.id = h.ToInt64(); w.pid = pid; w.title = t.ToString(); w.min = IsIconic(h); w.cloaked = c != 0; w.aumid = Aumid(h);
      w.x = r.L; w.y = r.T; w.width = r.Rt - r.L; w.height = r.B - r.T; l.Add(w); return true;
    }, IntPtr.Zero);
    return l.ToArray();
  }
  // Every window that may show, overlays and tool windows included, front first.
  public static OsdWin[] All() {
    List<OsdWin> l = new List<OsdWin>();
    EnumWindows(delegate(IntPtr h, IntPtr x) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int c = 0; DwmGetWindowAttribute(h, 14, out c, 4); if (c != 0) return true;
      StringBuilder t = new StringBuilder(256); GetWindowText(h, t, 256);
      R r; if (Frame(h, 9, out r, 16) != 0) return true; OsdWin w = new OsdWin(); uint pid; GetWindowThreadProcessId(h, out pid);
      w.id = h.ToInt64(); w.pid = pid; w.title = t.ToString(); w.ex = GetWindowLong(h, -20);
      w.x = r.L; w.y = r.T; w.width = r.Rt - r.L; w.height = r.B - r.T; l.Add(w); return true;
    }, IntPtr.Zero);
    return l.ToArray();
  }
  // As pen-win.js raises: joining the front window's input queue lets SetForegroundWindow through, else a
  // zero-distance mouse move makes this process the last to send input. Never a key.
  public static bool Raise(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int t = 0; t < 3 && GetForegroundWindow() != h; t++) {
      uint o; uint fg = GetWindowThreadProcessId(GetForegroundWindow(), out o), me = GetCurrentThreadId();
      bool on = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
      if (t > 0) mouse_event(1, 0, 0, 0, IntPtr.Zero);
      SetForegroundWindow(h); BringWindowToTop(h); if (on) AttachThreadInput(me, fg, false);
      for (int k = 0; k < 6 && GetForegroundWindow() != h; k++) Thread.Sleep(25);
    }
    for (int t = 0; t < 20 && GetForegroundWindow() != h; t++) Thread.Sleep(50);
    return GetForegroundWindow() == h && !IsIconic(h);
  }
}`;

const PS = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
${CS}
'@
[void][OsdApps]::SetProcessDpiAwarenessContext([IntPtr](-4))
$info = @{}
function Proc($id) {
  if (-not $info.ContainsKey($id)) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue; $path = ''; $desc = ''; $img = ''
    if ($p) { $img = $p.ProcessName + '.exe'; try { $path = $p.MainModule.FileName; $desc = $p.MainModule.FileVersionInfo.FileDescription } catch {} }
    $info[$id] = @{ image = $img; path = $path; desc = $desc }
  }
  $info[$id]
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# The screen given by the first rectangle as a JPEG; the other rectangles are black before it is scaled.
function Shot($width, $rects) {
  $s = $rects[0]; $full = New-Object System.Drawing.Bitmap ([int]$s[2]), ([int]$s[3]); $small = $null; $m = $null
  try {
    $g = [System.Drawing.Graphics]::FromImage($full); $g.CopyFromScreen([int]$s[0], [int]$s[1], 0, 0, $full.Size)
    for ($i = 1; $i -lt $rects.Count; $i++) { $q = $rects[$i]; $g.FillRectangle([System.Drawing.Brushes]::Black, [int]($q[0] - $s[0]) - 3, [int]($q[1] - $s[1]) - 3, [int]$q[2] + 6, [int]$q[3] + 6) }
    $g.Dispose(); $w = [Math]::Min($width, $full.Width)
    $small = New-Object System.Drawing.Bitmap $w, ([int]($full.Height * $w / $full.Width))
    $g = [System.Drawing.Graphics]::FromImage($small); $g.InterpolationMode = 'HighQualityBilinear'; $g.DrawImage($full, 0, 0, $small.Width, $small.Height); $g.Dispose()
    $enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $par = New-Object System.Drawing.Imaging.EncoderParameters 1; $par.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]70)
    $m = New-Object System.IO.MemoryStream; $small.Save($m, $enc, $par)
    '{"jpeg":"' + [Convert]::ToBase64String($m.ToArray()) + '"}'
  } finally { $full.Dispose(); if ($small) { $small.Dispose() }; if ($m) { $m.Dispose() } }
}
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line.Trim().Split(' ')
    if ($q[0] -eq 'shot') { $rects = $q[2] | ConvertFrom-Json; [Console]::Out.WriteLine((Shot ([int]$q[1]) $rects)); continue }
    if ($q[0] -eq 'windows') { $info.Clear(); $r = @{ windows = @(foreach ($x in [OsdApps]::All()) { @{ owner = ((Proc $x.pid).image -replace '\.exe$', ''); title = $x.title; ex = $x.ex; cloak = 0; x = $x.x; y = $x.y; width = $x.width; height = $x.height } }) } }
    elseif ($q[0] -eq 'raise') { $r = @{ raised = [OsdApps]::Raise([IntPtr][long]$q[1]) } }
    else {
      $h = [OsdApps]::GetForegroundWindow(); $fp = [uint32]0; [void][OsdApps]::GetWindowThreadProcessId($h, [ref]$fp)
      $info.Clear()
      $w = @(foreach ($x in [OsdApps]::List()) { $p = Proc $x.pid; @{ id = $x.id; pid = $x.pid; title = $x.title; aumid = $x.aumid; min = $x.min; cloaked = $x.cloaked; x = $x.x; y = $x.y; width = $x.width; height = $x.height; image = $p.image; path = $p.path; desc = $p.desc } })
      $s = @(foreach ($d in [System.Windows.Forms.Screen]::AllScreens) { @{ x = $d.Bounds.X; y = $d.Bounds.Y; width = $d.Bounds.Width; height = $d.Bounds.Height; main = $d.Primary } })
      $r = @{ front = $h.ToInt64(); pid = $fp; windows = $w; screens = $s }
    }
    [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress -Depth 5))
  } catch { [Console]::Out.WriteLine((@{ error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress)) }
}`;

export class WinHost {
  constructor({ start = spawn, timeoutMs = 8000 } = {}) { Object.assign(this, { start, timeoutMs, child: null, waiting: [], buf: "" }); }

  open() {
    if (this.child) return this.child;
    const script = join(mkdtempSync(join(tmpdir(), "osd-apps-")), "apps.ps1");
    writeFileSync(script, `\ufeff${PS}`); // a BOM: Windows PowerShell reads a file without one as ANSI
    const child = this.start("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    this.child = child;
    this.buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => this.read(d));
    const gone = () => { if (this.child === child) this.drop(new Error("the Windows app list process ended")); };
    child.on("error", gone); child.on("exit", gone); child.stdin.on?.("error", gone);
    for (const s of [child, child.stdin, child.stdout]) s.unref?.(); // never keeps the service alive
    return child;
  }

  read(d) {
    this.buf += d;
    for (let i; (i = this.buf.indexOf("\n")) >= 0;) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      let v; try { v = JSON.parse(line); } catch { continue; }
      if (v.ready) continue;
      const w = this.waiting.shift();
      if (w) { clearTimeout(w.timer); if (v.error) w.fail(new Error(v.error)); else w.ok(v); }
    }
  }

  drop(e) {
    const child = this.child;
    this.child = null;
    for (const w of this.waiting.splice(0)) { clearTimeout(w.timer); w.fail(e); }
    try { child?.kill(); } catch { /* already gone */ }
  }

  ask(line) {
    return new Promise((ok, fail) => {
      const child = this.open();
      // The first answer also waits for the process to start and compile.
      const timer = setTimeout(() => this.drop(new Error("the Windows app list process did not answer")), this.timeoutMs);
      this.waiting.push({ ok, fail, timer });
      child.stdin.write(`${line}\n`);
    });
  }
}

let host = null;
export const winHost = () => (host ??= new WinHost());
