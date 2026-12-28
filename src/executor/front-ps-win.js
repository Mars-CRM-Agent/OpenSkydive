// The PowerShell side of the Windows foreground route (front-input-win.js): one process per plan reads
// JSON requests from stdin, one per line, and answers each with one JSON line. Every click and key is
// posted with SendInput only after checking that the target window is still the foreground window
// (the check sits right before each event, as must() does in front-input.js); a click also checks that
// the window at the point belongs to the target's process. Errors keep front-input.js's words:
// "front-lost:<process>:" and "covered" mean nothing was posted for that action. Coordinates are
// physical pixels: the process is per-monitor DPI aware before any call.
const CS = String.raw`using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class OsdFront {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MI mi; [FieldOffset(8)] public KI ki; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern short VkKeyScanW(char c);
  [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint type);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);
  public static R Frame(IntPtr h) { R r; DwmGetWindowAttribute(h, 9, out r, 16); return r; }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static string Name(uint pid) { try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return "?"; } }
  public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowTextW(h, s, 512); return s.ToString(); }
  public static bool Alive(IntPtr h) { return IsWindow(h); }
  public static bool Shown(IntPtr h) { return IsWindowVisible(h) && !IsIconic(h); }
  public static bool Capturable(IntPtr h) { uint a; return !GetWindowDisplayAffinity(h, out a) || a == 0; }
  public static List<long> Tops(HashSet<uint> pids) {
    var o = new List<long>();
    EnumWindows((h, l) => { if (pids.Contains(Pid(h)) && IsWindowVisible(h) && Title(h).Length > 0) o.Add((long)h); return true; }, IntPtr.Zero);
    return o;
  }
  static void Send(IN i) {
    if (SendInput(1, new IN[] { i }, Marshal.SizeOf(typeof(IN))) != 1) throw new Exception("blocked: Windows refused the input (error " + Marshal.GetLastWin32Error() + "; is the window elevated?)");
  }
  public static void Must(IntPtr h) { IntPtr f = GetForegroundWindow(); if (f != h) throw new Exception("front-lost:" + Name(Pid(f)) + ":"); }
  // Foreground for h, as pen-win.js raises: join the front window's input queue, else a zero-distance
  // mouse move. Never a key: an Alt tap puts the app's menu bar into keyboard mode.
  public static bool Raise(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int t = 0; t < 3 && GetForegroundWindow() != h; t++) {
      uint u; uint fg = GetWindowThreadProcessId(GetForegroundWindow(), out u); uint me = GetCurrentThreadId();
      bool joined = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
      if (t > 0) { IN i = new IN(); i.type = 0; i.mi.flags = 0x0001; Send(i); }
      SetForegroundWindow(h); BringWindowToTop(h);
      if (joined) AttachThreadInput(me, fg, false);
      Thread.Sleep(150);
    }
    for (int t = 0; t < 20 && GetForegroundWindow() != h; t++) Thread.Sleep(50);
    return GetForegroundWindow() == h;
  }
  static void Mouse(int x, int y, uint f) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    IN i = new IN(); i.type = 0; i.mi.flags = f | 0x8000 | 0x4000 | 0x0001;
    i.mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1)); i.mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1)); Send(i);
  }
  public static void Click(IntPtr h, int x, int y) {
    P p; p.X = x; p.Y = y;
    if (Pid(GetAncestor(WindowFromPoint(p), 2)) != Pid(h)) throw new Exception("covered");
    foreach (uint f in new uint[] { 0, 0x0002, 0x0004 }) { Must(h); Mouse(x, y, f); Thread.Sleep(60); }
  }
  static void KeyEv(ushort vk, bool ext, bool up) {
    IN i = new IN(); i.type = 1; i.ki.vk = vk; i.ki.scan = (ushort)MapVirtualKeyW(vk, 0);
    i.ki.flags = (ext ? 1u : 0u) | (up ? 2u : 0u); Send(i);
  }
  // One key with its modifiers; a character key gets its layout's key and shift state. Every key that
  // went down comes up again, even when a check stops the press halfway.
  public static void Key(IntPtr h, int vk, bool ext, string ch, int[] mods) {
    var all = new List<int>(mods);
    if (!string.IsNullOrEmpty(ch)) {
      short s = VkKeyScanW(ch[0]); if (s == -1) throw new Exception("unknown key: " + ch);
      vk = s & 0xff; int st = (s >> 8) & 0xff;
      if ((st & 1) != 0 && !all.Contains(0x10)) all.Add(0x10); if ((st & 2) != 0 && !all.Contains(0x11)) all.Add(0x11); if ((st & 4) != 0 && !all.Contains(0x12)) all.Add(0x12);
    }
    var down = new List<int>();
    try {
      foreach (int m in all) { Must(h); KeyEv((ushort)m, m == 0x5b, false); down.Add(m); }
      Must(h); KeyEv((ushort)vk, ext, false); down.Add(-1); Thread.Sleep(30);
    } finally {
      for (int k = down.Count - 1; k >= 0; k--) { try { if (down[k] == -1) KeyEv((ushort)vk, ext, true); else KeyEv((ushort)down[k], down[k] == 0x5b, true); } catch { } }
      Thread.Sleep(60);
    }
  }
}`;

// Clipboard: every format that reads back is saved and put back after the paste; the pasted text is
// marked for neither clipboard history nor cloud sync (Win+V would otherwise keep the message).
export const FRONT_PS = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
${CS}
'@
[void][OsdFront]::SetProcessDpiAwarenessContext([IntPtr](-4))
$utf8 = New-Object Text.UTF8Encoding($false); [Console]::OutputEncoding = $utf8
function Out($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 5)); [Console]::Out.Flush() }
function Fr($h) { $f = [OsdFront]::Frame($h); @{ hwnd = [long]$h; pid = [OsdFront]::Pid($h); x = $f.L; y = $f.T; width = $f.Rt - $f.L; height = $f.B - $f.T } }
function Zero { New-Object IO.MemoryStream(,[byte[]](0, 0, 0, 0)) }
function SaveClip {
  $d = [Windows.Forms.Clipboard]::GetDataObject(); if (-not $d) { return $null }
  $keep = New-Object Windows.Forms.DataObject; $n = 0
  foreach ($f in $d.GetFormats($false)) { try { $v = $d.GetData($f, $false); if ($null -ne $v) { $keep.SetData($f, $false, $v); $n++ } } catch {} }
  if ($n) { $keep } else { $null }
}
function Paste($h, $text) {
  $saved = SaveClip
  $o = New-Object Windows.Forms.DataObject; $o.SetText([string]$text, [Windows.Forms.TextDataFormat]::UnicodeText)
  foreach ($f in 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard', 'ExcludeClipboardContentFromMonitorProcessing') { $o.SetData($f, $false, (Zero)) }
  [Windows.Forms.Clipboard]::SetDataObject($o, $true, 10, 100); Start-Sleep -Milliseconds 100
  try { [OsdFront]::Key($h, 0x56, $false, '', [int[]]@(0x11)); Start-Sleep -Milliseconds 500 }
  finally { if ($saved) { [Windows.Forms.Clipboard]::SetDataObject($saved, $true, 10, 100) } else { [Windows.Forms.Clipboard]::Clear() } }
}
while ($true) {
  $line = [Console]::In.ReadLine(); if ($null -eq $line) { break }
  try {
    $q = $line | ConvertFrom-Json; $h = [IntPtr][long]$q.hwnd
    switch ($q.op) {
      'front' { $f = [OsdFront]::GetForegroundWindow(); Out @{ ok = $true; hwnd = [long]$f; pid = [OsdFront]::Pid($f) } }
      'point' { $c = New-Object OsdFront+P; [void][OsdFront]::GetCursorPos([ref]$c); Out @{ ok = $true; x = $c.X; y = $c.Y } }
      'move' { [void][OsdFront]::SetCursorPos([int]$q.x, [int]$q.y); Out @{ ok = $true } }
      'raise' { $up = [OsdFront]::Alive($h) -and [OsdFront]::Raise($h); if ($up) { Start-Sleep -Milliseconds 250 }; Out @{ ok = $true; up = $up; frame = $(if ($up) { Fr $h } else { $null }) } }
      'still' { $up = [OsdFront]::GetForegroundWindow() -eq $h; Out @{ ok = $true; up = $up; frame = $(if ($up) { Fr $h } else { $null }) } }
      'title' { Out @{ ok = $true; alive = [OsdFront]::Alive($h); title = $(if ([OsdFront]::Alive($h)) { [OsdFront]::Title($h) } else { '' }) } }
      'click' { [OsdFront]::Click($h, [int][Math]::Round($q.x), [int][Math]::Round($q.y)); Out @{ ok = $true; result = 'clicked' } }
      'keys' { foreach ($k in $q.keys) { [OsdFront]::Key($h, [int]$k.vk, [bool]$k.ext, [string]$k.ch, [int[]]@($k.mods)) }; Out @{ ok = $true; result = 'pressed' } }
      'paste' { Paste $h $q.text; Out @{ ok = $true; result = 'pasted' } }
      'windows' {
        $pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
        foreach ($n in $q.names) { foreach ($p in (Get-Process -Name $n -ErrorAction SilentlyContinue)) { [void]$pids.Add([uint32]$p.Id) } }
        $list = @(foreach ($w in [OsdFront]::Tops($pids)) { $wh = [IntPtr]$w; $f = Fr $wh
          if ($f.width -gt 200 -and $f.height -gt 200) { @{ id = $w; title = [OsdFront]::Title($wh); onscreen = [OsdFront]::Shown($wh); capturable = [OsdFront]::Capturable($wh); x = $f.x; y = $f.y; width = $f.width; height = $f.height } } })
        Out @{ ok = $true; windows = $list }
      }
      default { Out @{ ok = $false; error = "unknown op $($q.op)" } }
    }
  } catch { Out @{ ok = $false; error = $_.Exception.Message } }
}`;
