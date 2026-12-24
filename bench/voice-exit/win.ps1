# Spoken exits end to end on Windows (the counterpart of mac.js). Run it on the ROG inside win-lock, as an
# interactive scheduled task. Per case: a service of the build's own checkout on -Port (its log in its own dir), the
# build's OpenSkydive.exe in voice mode (--show voice-mode) fed one timeline WAV from OPENSKYDIVE_VOICE_FILE (the
# case's takes with their silences, made by clips.js), and a watcher of that process's visible windows. Judged like
# mac.js: the exit answered without a model, the bar gone and staying gone, the take after it never heard, the run
# stopped, the app quitting only for "quit OpenSkydive", and no process of the build left after it is closed.
#   powershell -File win.ps1 -Checkout C:\src\osd-exit -Label after -Clips C:\src\osd-exit-clips -Out r.json
param(
  [Parameter(Mandatory)] [string] $Checkout, [Parameter(Mandatory)] [string] $Clips, [Parameter(Mandatory)] [string] $Out,
  [string] $Label = "run", [int] $Port = 18941, [int] $Reps = 3, [string] $Cases = ""
)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Wins {
  delegate bool Enum(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Enum f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  public struct RECT { public int L, T, R, B; }
  // Visible, uncloaked windows of one process with a size, as "class WxH" (the bar, the run badge, the output card).
  public static string[] Of(uint pid) {
    var list = new List<string>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      RECT r; GetWindowRect(h, out r); if (r.R - r.L < 8 || r.B - r.T < 8) return true;
      var c = new StringBuilder(128); GetClassName(h, c, 128);
      list.Add(c + " " + (r.R - r.L) + "x" + (r.B - r.T)); return true;
    }, IntPtr.Zero);
    return list.ToArray();
  }
}
"@
$manifest = Get-Content (Join-Path $Clips "manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$exe = Join-Path $Checkout "app-win\build\OpenSkydive.exe"
$node = "$env:LOCALAPPDATA\Programs\OpenSkydive\runtime\node.exe"
$work = Join-Path $env:TEMP "osd-voice-exit-$Label"; New-Item -ItemType Directory -Force $work | Out-Null
$svcDir = Join-Path $work "svc"; New-Item -ItemType Directory -Force $svcDir | Out-Null
$svcLog = Join-Path $svcDir "openskydive.log"
function Ms($d) { [long]([DateTimeOffset]$d).ToUnixTimeMilliseconds() }
function At($line) { Ms ([DateTime]::Parse($line.Split(" ")[0]).ToUniversalTime()) }
function Mine { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($Checkout, "OrdinalIgnoreCase") -and $_.Name -ne "node.exe" }) }

$env:OPENSKYDIVE_LOG_DIR = $svcDir
$service = Start-Process -FilePath $node -ArgumentList @("`"$Checkout\bin\openskydive.js`"", "serve", "--port", "$Port") -PassThru -WindowStyle Hidden
for ($i = 0; $i -lt 60; $i++) { try { Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Milliseconds 500 } }
$prefs = Get-Content "$env:LOCALAPPDATA\OpenSkydive\app-settings.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$results = @()
foreach ($rep in 1..$Reps) {
  foreach ($c in $manifest) {
    if ($Cases -and -not ($Cases.Split(",") -contains $c.id)) { continue }
    Get-Process CalculatorApp -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Process calc.exe; Start-Sleep -Milliseconds 1500 # what a mistaken "退出" as a task would act on: harmless
    $appDir = Join-Path $work "app-$($c.id)-$rep"; New-Item -ItemType Directory -Force $appDir | Out-Null
    $prefs.SpeakReplies = [bool]$c.speak
    [IO.File]::WriteAllText((Join-Path $appDir "app-settings.json"), ($prefs | ConvertTo-Json -Depth 20))
    $offset = (Get-Item $svcLog).Length
    $env:OPENSKYDIVE_LOG_DIR = $appDir; $env:OPENSKYDIVE_PORT = "$Port"; $env:OPENSKYDIVE_VOICE_FILE = Join-Path $Clips $c.file
    $t0 = Ms (Get-Date)
    $app = Start-Process -FilePath $exe -ArgumentList @("--allow-multiple", "--show", "voice-mode") -PassThru
    $watch = @(); $lines = @(); $last = ""; $deadline = $t0 + 1000 * $c.seconds
    while ((Ms (Get-Date)) -lt $deadline) {
      $now = Ms (Get-Date)
      $w = if ($app.HasExited) { @() } else { [Wins]::Of([uint32]$app.Id) }
      $s = ($w | Sort-Object) -join ";"
      if ($s -ne $last) { $watch += [pscustomobject]@{ t = $now; windows = @($w) }; $last = $s }
      $fs = [IO.File]::Open($svcLog, "Open", "Read", "ReadWrite"); [void]$fs.Seek($offset, 0)
      $lines = (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd().Split("`n") | Where-Object { $_ -match "^\S+ $($service.Id) " }; $fs.Close()
      $exit = $lines | Where-Object { $_ -match "agent intent ignored by command \(exit" } | Select-Object -First 1
      if ($c.expect -eq "app" -and $exit -and $app.HasExited) { break }
      if ($exit -and ($now - (At $exit)) -gt 8000) { break }
      if ($c.expect -eq "task" -and ($lines | Where-Object { $_ -match " status (done|error|stopped)\b" })) { break }
      if (-not $exit -and ($now - $t0) -gt 30000) { break }
      Start-Sleep -Milliseconds 50
    }
    $alive = -not $app.HasExited
    if ($alive) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue } # the tray's Quit is checked by hand
    Start-Sleep -Seconds 2
    $left = @(Mine | ForEach-Object { "$($_.Name) $($_.ProcessId)" })
    Mine | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $results += [pscustomobject]@{ label = $Label; case = $c.id; rep = $rep; expect = $c.expect; t0 = $t0; alive = $alive; residue = $left; watch = $watch; log = @($lines) }
    Write-Host "$Label $($c.id) #$rep alive=$alive windows=$($watch.Count) lines=$($lines.Count)"
    [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject @($results) -Depth 8), (New-Object Text.UTF8Encoding($false)))
  }
}
Stop-Process -Id $service.Id -Force -ErrorAction SilentlyContinue
