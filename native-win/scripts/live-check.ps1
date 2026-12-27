# Live check of openskydive-native.exe on a Windows desktop. Run it in the interactive session
# at normal integrity (run-live.ps1 does that through a one-shot scheduled task). For every app
# and op it records latency, the reply, and the foreground window, focused window and cursor
# before and after, measured here, independently of the helper.
param(
  [string]$Exe = "$PSScriptRoot\..\target\release\openskydive-native.exe",
  [string]$Out = "$PSScriptRoot\..\target\live",
  [string[]]$Apps = @('Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', 'charmap', 'notepad', 'explorer')
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Probe {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct GTI { public int cb, flags; public IntPtr active, focus, capture, menu, move, caret; public RECT rc; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(int tid, ref GTI g);
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  static string ProcName(int pid) { try { return System.Diagnostics.Process.GetProcessById(pid).ProcessName; } catch { return ""; } }
  // Visible top-level windows as "hwnd<TAB>app<TAB>title". A UWP app's window belongs to ApplicationFrameHost:
  // its app is the process of the hosted child window.
  public static System.Collections.Generic.List<string> Tops() {
    var l = new System.Collections.Generic.List<string>();
    EnumWindows((h, x) => {
      if (!IsWindowVisible(h)) return true;
      int pid; GetWindowThreadProcessId(h, out pid); var app = ProcName(pid);
      if (app == "ApplicationFrameHost") EnumChildWindows(h, (c, y) => { int cp; GetWindowThreadProcessId(c, out cp); if (cp != pid) { app = ProcName(cp); return false; } return true; }, IntPtr.Zero);
      var t = new System.Text.StringBuilder(512); GetWindowText(h, t, 512);
      l.Add(h.ToInt64() + "\t" + app + "\t" + t); return true;
    }, IntPtr.Zero);
    return l;
  }
  public static System.Collections.Generic.List<long> Cabinets() {
    var l = new System.Collections.Generic.List<long>(); IntPtr h = IntPtr.Zero;
    while ((h = FindWindowEx(IntPtr.Zero, h, "CabinetWClass", null)) != IntPtr.Zero) l.Add(h.ToInt64());
    return l;
  }
  public static string Snap() {
    var fg = GetForegroundWindow(); POINT p; GetCursorPos(out p);
    var g = new GTI(); g.cb = Marshal.SizeOf(typeof(GTI));
    GetGUIThreadInfo(GetWindowThreadProcessId(fg, IntPtr.Zero), ref g);
    return fg.ToInt64() + "/" + g.focus.ToInt64() + "/" + p.X + "," + p.Y;
  }
}
'@
# Remember which windows are already open, so the cleanup closes only windows this check opened. It never ends a
# process: Windows 11 Notepad keeps every window, a person's included, in one process.
$names = 'CalculatorApp', 'charmap', 'notepad'
$topsBefore = @([Probe]::Tops() | ForEach-Object { ($_ -split "`t")[0] })
$cabsBefore = [Probe]::Cabinets()
# A Notepad at normal integrity with Chinese text, started minimized: frame must restore it
# without activating it, and OCR must read the text.
$note = Join-Path $Out 'osd-core-notes.txt'
$zh = -join [char[]](0x539F, 0x751F, 0x52A9, 0x624B, 0x000D, 0x000A, 0x4F60, 0x597D, 0xFF0C, 0x4E16, 0x754C)  # Chinese text from code points: PowerShell 5 reads a BOM-less script as ANSI
Set-Content -Encoding utf8 $note "OpenSkydive $zh Hello 123"
Start-Process notepad.exe -ArgumentList "`"$note`"" -WindowStyle Minimized
Start-Sleep -Seconds 2
$pipe = "openskydive-native-$env:USERNAME"
$helper = Start-Process -FilePath $Exe -PassThru
Start-Sleep -Milliseconds 500
$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipe, [System.IO.Pipes.PipeDirection]::InOut)
$c.Connect(5000)
$enc = New-Object System.Text.UTF8Encoding $false
$w = New-Object System.IO.StreamWriter($c, $enc); $w.AutoFlush = $true
$r = New-Object System.IO.StreamReader($c, $enc)
$script:id = 0
$log = Join-Path $Out 'results.jsonl'
Remove-Item $log -ErrorAction SilentlyContinue
function Call($app, $req, $tag) {
  $script:id++
  $req.id = $script:id
  $before = [Probe]::Snap()
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $w.WriteLine(($req | ConvertTo-Json -Compress -Depth 6))
  $line = $r.ReadLine()
  $ms = $sw.Elapsed.TotalMilliseconds
  $after = [Probe]::Snap()
  $resp = $line | ConvertFrom-Json
  if ($resp.png) {
    [IO.File]::WriteAllBytes((Join-Path $Out "$tag.png"), [Convert]::FromBase64String($resp.png))
    $resp.png = "<$($resp.png.Length) chars>"
  }
  if ($resp.text -is [string]) { Set-Content -Encoding utf8 (Join-Path $Out "$tag.txt") $resp.text; $resp.text = "<$($resp.text.Length) chars>" }
  elseif ($resp.text) { Set-Content -Encoding utf8 (Join-Path $Out "$tag.ocr.json") ($resp.text | ConvertTo-Json -Depth 4); $resp.text = "<$(@($resp.text).Count) lines>" }
  $rec = [ordered]@{ app = $app; op = $req.op; tag = $tag; ms = [math]::Round($ms, 1); unchanged = ($before -eq $after); before = $before; after = $after; reply = $resp }
  Add-Content -Encoding utf8 $log ($rec | ConvertTo-Json -Compress -Depth 6)
  return $resp
}
Call '' @{ op = 'health' } 'health' | Out-Null
$i = 0
foreach ($app in ($Apps | ForEach-Object { $_ -split "," })) {
  $i++
  $t = "a$i"
  Call $app @{ op = 'window'; app = $app } "$t-window" | Out-Null
  Call $app @{ op = 'ax'; app = $app } "$t-ax" | Out-Null
  Call $app @{ op = 'ax'; app = $app } "$t-ax2" | Out-Null
  Call $app @{ op = 'frame'; app = $app } "$t-frame" | Out-Null
  Call $app @{ op = 'frame'; app = $app; ocr = $true } "$t-ocr" | Out-Null
  Call $app @{ op = 'hash'; app = $app } "$t-hash" | Out-Null
  Call $app @{ op = 'hash'; app = $app } "$t-hash2" | Out-Null
  Call $app @{ op = 'element'; app = $app; index = 1 } "$t-element" | Out-Null
}
Call '' @{ op = 'reset' } 'reset' | Out-Null
$c.Dispose()
Stop-Process -Id $helper.Id -ErrorAction SilentlyContinue
# Close (WM_CLOSE) a window only when it is new since the start, belongs to an app this check drives and, for
# Notepad, shows this check's own file. A file Notepad opened as a tab in a window that was already there is left.
foreach ($row in [Probe]::Tops()) {
  $h, $app, $title = $row -split "`t", 3
  if ($topsBefore -contains $h -or $names -notcontains $app) { continue }
  if ($app -eq 'notepad' -and $title -notlike '*osd-core-notes*') { Add-Content $log "{`"cleanup`":`"left $app window $h (not this check's file)`"}"; continue }
  Add-Content $log "{`"cleanup`":`"$app window $h`"}"; [Probe]::PostMessage([IntPtr][long]$h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
}
[Probe]::Cabinets() | Where-Object { $cabsBefore -notcontains $_ } |
  ForEach-Object { Add-Content $log "{`"cleanup`":`"explorer window $_`"}"; [Probe]::PostMessage([IntPtr]$_, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }
'done' | Set-Content (Join-Path $Out 'done.txt')
