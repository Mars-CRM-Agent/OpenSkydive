// Resident PowerShell process for what the service asks of the Windows desktop between tool calls: every app
// window (minimized ones and those on another virtual desktop included), which one is in front, and bringing one
// forward. A PowerShell start plus Add-Type costs about a second; here it is paid once, when the service warms up.
// One request per line on stdin, one JSON line back, in order: "list", "raise <hwnd>", "max <hwnd>", "unmax <hwnd>",
// "link <a shortcut's path in base64>" and "windows" (every visible one, overlays included). It never captures the
// screen: Windows Defender takes a script that does for a screen grabber (2026-12-25), so pictures come from the native
// helper (screen-picture.js).
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CS = `using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public class OsdWin { public long id; public uint pid; public string path; public string title; public string aumid; public bool min; public bool cloaked; public int x, y, width, height, ex; }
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
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int f, StringBuilder s, ref int n);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int r, int s);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int Frame(IntPtr h, int a, out R r, int s);
  // The program of a process, asked for by id. Get-Process -Id walks every process on the PC each time: 46 ms a window.
  static string Program(uint pid) {
    IntPtr h = OpenProcess(0x1000, false, pid); if (h == IntPtr.Zero) return "";
    StringBuilder s = new StringBuilder(1024); int n = 1024; bool ok = QueryFullProcessImageName(h, 0, s, ref n); CloseHandle(h); return ok ? s.ToString() : "";
  }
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
      w.id = h.ToInt64(); w.pid = pid; w.path = Program(pid); w.title = t.ToString(); w.min = IsIconic(h); w.cloaked = c != 0; w.aumid = Aumid(h);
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
      w.id = h.ToInt64(); w.pid = pid; w.path = Program(pid); w.title = t.ToString(); w.ex = GetWindowLong(h, -20);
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
  // Maximizes a window or puts it back, and reads that back. Async: a window that hangs must not hang this process.
  public static bool Zoom(IntPtr h, bool on) {
    if (IsZoomed(h) != on) ShowWindowAsync(h, on ? 3 : 9);
    for (int t = 0; t < 40 && IsZoomed(h) != on; t++) Thread.Sleep(25);
    return IsZoomed(h) == on;
  }
}`;

const PS = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
${CS}
'@
[void][OsdApps]::SetProcessDpiAwarenessContext([IntPtr](-4))
$desc = @{}
function Proc($x) {
  $path = $x.path
  if (-not $path) { $p = Get-Process -Id $x.pid -ErrorAction SilentlyContinue; return @{ image = $(if ($p) { $p.ProcessName + '.exe' } else { '' }); path = ''; desc = '' } }
  if (-not $desc.ContainsKey($path)) { $d = ''; try { $d = [Diagnostics.FileVersionInfo]::GetVersionInfo($path).FileDescription } catch {}; $desc[$path] = $d }
  @{ image = [IO.Path]::GetFileName($path); path = $path; desc = $desc[$path] }
}
Add-Type -AssemblyName System.Windows.Forms
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line.Trim().Split(' ')
    if ($q[0] -eq 'windows') { $r = @{ windows = @(foreach ($x in [OsdApps]::All()) { @{ owner = ((Proc $x).image -replace '\.exe$', ''); title = $x.title; ex = $x.ex; cloak = 0; x = $x.x; y = $x.y; width = $x.width; height = $x.height } }) } }
    elseif ($q[0] -eq 'raise') { $r = @{ raised = [OsdApps]::Raise([IntPtr][long]$q[1]) } }
    elseif ($q[0] -eq 'max' -or $q[0] -eq 'unmax') { $r = @{ done = [OsdApps]::Zoom([IntPtr][long]$q[1], $q[0] -eq 'max') } }
    elseif ($q[0] -eq 'link') { $r = @{ path = (New-Object -ComObject WScript.Shell).CreateShortcut([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($q[1]))).TargetPath } }
    else {
      $h = [OsdApps]::GetForegroundWindow(); $fp = [uint32]0; [void][OsdApps]::GetWindowThreadProcessId($h, [ref]$fp)
      $w = @(foreach ($x in [OsdApps]::List()) { $p = Proc $x; @{ id = $x.id; pid = $x.pid; title = $x.title; aumid = $x.aumid; min = $x.min; cloaked = $x.cloaked; x = $x.x; y = $x.y; width = $x.width; height = $x.height; image = $p.image; path = $p.path; desc = $p.desc } })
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
