# Shared part of every Windows desk test (docs/desk-tests.md), taken from scripts that ran clean on the test PC: the
# screen-board session and preflight, the voice-direct runner and the service's Windows OCR. Dot-sourced by entry.ps1
# with the suite's step script, so all three share one script scope: names here start with Desk, and pslint.js
# rejects two spellings of one variable across the three files. No exit anywhere (win-ps --interactive, pslint.js).
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
if (-not ('DeskWin' -as [type])) {
  Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class DeskWin {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, IntPtr e);
  [DllImport("user32.dll")] public static extern bool EnumWindows(P f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  // Visible, titled top-level windows of processes not in keep, the shell's own left out.
  public static List<IntPtr> Others(int[] keep) { var o = new List<IntPtr>(); var set = new HashSet<int>(keep);
    var shell = new HashSet<string> { "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Progman", "WorkerW", "Windows.UI.Core.CoreWindow", "CEF-OSC-WIDGET", "Open With Dummy Window Class For Interim Dialog" };
    EnumWindows(delegate(IntPtr h, IntPtr l) { uint p; GetWindowThreadProcessId(h, out p);
      var t = new System.Text.StringBuilder(256); var c = new System.Text.StringBuilder(256); GetWindowText(h, t, 256); GetClassName(h, c, 256);
      if (IsWindowVisible(h) && t.Length > 0 && !set.Contains((int)p) && !shell.Contains(c.ToString())) o.Add(h); return true; }, IntPtr.Zero); return o; }
}
"@
}
[void][DeskWin]::SetProcessDpiAwarenessContext([IntPtr](-4))

$script:DeskDir = $null; $script:DeskRoot = $null; $script:DeskDeadline = [DateTime]::MaxValue

# Run folder, deadline and the files the cleanup reads (owned.txt, hidden.txt): written as things happen, so a
# cleanup run from another session after a timeout finds them (Stop-DeskRun).
function Initialize-Desk([string]$Dir, [int]$LimitSeconds) {
  $script:DeskDir = $Dir; $script:DeskRoot = Split-Path $Dir -Parent; New-Item -ItemType Directory -Force $Dir | Out-Null
  $script:DeskDeadline = (Get-Date).AddSeconds($LimitSeconds)
}
function Get-DeskLeft { [int]($script:DeskDeadline - (Get-Date)).TotalSeconds }

# One JSON line per step event; the Mac side reads events.jsonl and reports through hostq (report.js).
function Write-DeskEvent([hashtable]$Fields) {
  $Fields.t = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  [IO.File]::AppendAllText("$script:DeskDir\events.jsonl", (ConvertTo-Json -InputObject $Fields -Compress -Depth 5) + "`n", [Text.UTF8Encoding]::new($false))
}
function Write-DeskLog([string]$Message) { "$(Get-Date -Format 'HH:mm:ss') $Message" | Out-File "$script:DeskDir\run.log" -Append -Encoding utf8 }

# Children: every process the test starts is recorded (pid and start time); the cleanup stops exactly these and
# their descendants, never a process by name.
function Start-DeskProcess([string]$FilePath, [string[]]$ArgumentList = @(), [string]$WorkingDirectory = '', [switch]$Hidden, [string]$StdOut = '', [string]$StdErr = '') {
  $sp = @{ FilePath = $FilePath; PassThru = $true }
  if ($ArgumentList.Count) { $sp.ArgumentList = $ArgumentList }
  if ($WorkingDirectory) { $sp.WorkingDirectory = $WorkingDirectory }
  if ($Hidden) { $sp.WindowStyle = 'Hidden' }
  if ($StdOut) { $sp.RedirectStandardOutput = $StdOut }
  if ($StdErr) { $sp.RedirectStandardError = $StdErr }
  $proc = Start-Process @sp
  if ($proc) { "$($proc.Id) $($proc.StartTime.ToFileTimeUtc())" | Out-File "$script:DeskDir\owned.txt" -Append -Encoding ascii }
  $proc
}
function Get-DeskTree([int[]]$Seeds) {
  $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $seen = New-Object 'System.Collections.Generic.HashSet[int]'; $todo = [System.Collections.Generic.Queue[int]]::new()
  foreach ($r in $Seeds) { if ($seen.Add($r)) { $todo.Enqueue($r) } }
  while ($todo.Count) { $cur = $todo.Dequeue(); foreach ($c in $all | Where-Object { $_.ParentProcessId -eq $cur }) { if ($seen.Add([int]$c.ProcessId)) { $todo.Enqueue([int]$c.ProcessId) } } }
  @($seen)
}
# Stops what this run started (owned.txt, matched by start time so a reused pid is never hit) and its descendants.
function Stop-DeskOwned {
  $list = "$script:DeskDir\owned.txt"; if (-not (Test-Path $list)) { return 0 }
  $alive = @(foreach ($row in Get-Content $list) { $id, $born = $row.Split(' '); $proc = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue; if ($proc -and $proc.StartTime -and $proc.StartTime.ToFileTimeUtc() -eq [long]$born) { [int]$id } })
  $tree = if ($alive.Count) { Get-DeskTree $alive } else { @() }
  foreach ($id in $tree) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
  $tree.Count
}

# Other windows on the shared desktop (bars of other OpenSkydive builds, consoles and documents of other jobs covered
# pages on 2026-12-24): hidden while this run holds the lock, each handle written down at once, shown again by
# Restore-DeskWindows, which any later cleanup may call again (it empties the list).
function Get-DeskAncestors { $line = @(); $cur = $PID; while ($cur -and $line -notcontains $cur) { $line += $cur; $cur = (Get-CimInstance Win32_Process -Filter "ProcessId=$cur" -ErrorAction SilentlyContinue).ParentProcessId }; $line }
function Hide-DeskOthers([int[]]$Keep = @()) {
  $own = @(Get-DeskAncestors) + $Keep + @(Get-DeskTree @(foreach ($row in Get-Content "$script:DeskDir\owned.txt" -ErrorAction SilentlyContinue) { [int]$row.Split(' ')[0] }))
  $count = 0
  foreach ($h in [DeskWin]::Others([int[]]$own)) { if ([DeskWin]::ShowWindow($h, 0)) { "$h" | Out-File "$script:DeskDir\hidden.txt" -Append -Encoding ascii; $count++ } }
  $count
}
function Restore-DeskWindows {
  $list = "$script:DeskDir\hidden.txt"; if (-not (Test-Path $list)) { return 0 }
  $handles = @(Get-Content $list | Select-Object -Unique); Remove-Item $list -Force
  foreach ($h in $handles) { $ptr = [IntPtr][long]$h; if ([DeskWin]::IsWindow($ptr)) { [void][DeskWin]::ShowWindow($ptr, 8) } }
  $handles.Count
}

# The window of this test's own process (never another session's window of the same app).
function Find-DeskWindow([int[]]$Ids, [int]$Seconds = 10) {
  $until = (Get-Date).AddSeconds($Seconds)
  do { $win = Get-Process -Id $Ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Sort-Object StartTime -Descending | Select-Object -First 1
       if ($win) { return $win.MainWindowHandle }; Start-Sleep -Milliseconds 300 } while ((Get-Date) -lt $until)
  [IntPtr]::Zero
}
# Front and topmost: elevated windows of other jobs cannot be hidden from a medium-integrity task, so the test's own
# window is kept above them instead.
function Set-DeskFront([IntPtr]$Handle, [switch]$Topmost) {
  [DeskWin]::keybd_event(0x12, 0, 0, [IntPtr]::Zero); [DeskWin]::keybd_event(0x12, 0, 2, [IntPtr]::Zero)
  [void][DeskWin]::SetForegroundWindow($Handle)
  if ($Topmost) { [void][DeskWin]::SetWindowPos($Handle, [IntPtr](-1), 0, 0, 0, 0, 0x13) }
}
function Close-DeskWindow([IntPtr]$Handle) { [void][DeskWin]::SetWindowPos($Handle, [IntPtr](-2), 0, 0, 0, 0, 0x13) }

# Full primary-screen still (physical pixels: the process is per-monitor DPI aware).
function Save-DeskStill([string]$Path) {
  $sb = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap($sb.Width, $sb.Height); $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $gfx.CopyFromScreen($sb.X, $sb.Y, 0, 0, $bmp.Size); $gfx.Dispose(); $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  $Path
}

# Screen recording on the GPU (desktop duplication into NVENC); stopped with q so the file is finalised.
function Start-DeskRecording([string]$Path, [string]$Ffmpeg = 'ffmpeg.exe') {
  $psi = New-Object System.Diagnostics.ProcessStartInfo $Ffmpeg, "-loglevel error -f lavfi -i ddagrab=output_idx=0:framerate=30:draw_mouse=1 -vf hwdownload,format=bgra -c:v h264_nvenc -preset p5 -rc constqp -qp 22 -g 30 -y `"$Path`""
  $psi.UseShellExecute = $false; $psi.RedirectStandardInput = $true; $psi.CreateNoWindow = $true
  $rec = [System.Diagnostics.Process]::Start($psi)
  "$($rec.Id) $($rec.StartTime.ToFileTimeUtc())" | Out-File "$script:DeskDir\owned.txt" -Append -Encoding ascii
  $rec
}
function Stop-DeskRecording($Recorder) {
  if (-not $Recorder -or $Recorder.HasExited) { return }
  try { $Recorder.StandardInput.Write('q'); $Recorder.StandardInput.Close() } catch { }
  if (-not $Recorder.WaitForExit(15000)) { Stop-Process -Id $Recorder.Id -Force -ErrorAction SilentlyContinue }
}

. "$PSScriptRoot\ocr.ps1"

# Memory, as the slot scripts logged it before each batch.
function Get-DeskMemory {
  $os = Get-CimInstance Win32_OperatingSystem
  @{ free_gib = [math]::Round($os.FreePhysicalMemory / 1MB, 1); total_gib = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1); commit_free_gib = [math]::Round($os.FreeVirtualMemory / 1MB, 1) }
}

# Waits for a condition with a limit; the step limit is enforced by the step itself, so nothing outlives its lock.
function Wait-DeskUntil([scriptblock]$Condition, [int]$Seconds, [int]$EveryMs = 300) {
  $until = (Get-Date).AddSeconds([Math]::Min($Seconds, [Math]::Max(1, (Get-DeskLeft))))
  do { if (& $Condition) { return $true }; Start-Sleep -Milliseconds $EveryMs } while ((Get-Date) -lt $until)
  $false
}
