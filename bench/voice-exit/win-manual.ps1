# Manual ways out on Windows, pressed for real (the counterpart of manual.js): the bar's or RunBadge's Stop button,
# Esc, the stop hotkey, the tray menu's Stop, collapsing the bar (the launcher hotkey) and the voice key, in three states:
#   listening  the bar in voice mode on the real microphone (--show voice-mode), no task;
#   running    a typed task runs (--run), the bar collapsed into RunBadge;
#   steering   a task runs and the launcher hotkey brings the bar back, listening.
# Per press: the copy's microphone use as Windows records it (winkeys.ps1 Mic-On), its windows by title, the run's last
# status and any tool call after it in the service log (the executor captures a window per call only, in
# native-win capture.rs, so no tool call after the stop means no capture), and whether the bar opens and listens again.
# Run it on the ROG inside win-lock, as an interactive process; the copy gets its own keys, so the installed app's
# Ctrl+Alt+Space, Ctrl+Alt+Esc and Left Alt stay out of it.
#   powershell -File win-manual.ps1 -Checkout C:\src\osd-exit -Out r.json [-Reps 1] [-Cases running/stopkey,...]
param([Parameter(Mandatory)] [string] $Checkout, [Parameter(Mandatory)] [string] $Out, [string] $Label = "after",
  [int] $Port = 18942, [int] $Reps = 1, [string] $Cases = "")
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "winkeys.ps1")
$exe = Join-Path $Checkout "app-win\build\OpenSkydive.exe"
$node = (Get-Command node.exe -ErrorAction Stop).Source
$TASK = "打开计算器，算一加二加三一直加到二十"
$work = Join-Path $env:TEMP "osd-manual-$Label"; Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
$svcDir = Join-Path $work "svc"; New-Item -ItemType Directory -Force $svcDir | Out-Null
$svcLog = Join-Path $svcDir "openskydive.log"
function Ms { [long]([DateTimeOffset](Get-Date)).ToUnixTimeMilliseconds() }
function At($line) { [long]([DateTimeOffset][DateTime]::Parse($line.Split(" ")[0]).ToUniversalTime()).ToUnixTimeMilliseconds() }
function Since($offset) {
  $fs = [IO.File]::Open($svcLog, "Open", "Read", "ReadWrite"); [void]$fs.Seek($offset, 0)
  $t = (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd(); $fs.Close(); @($t.Split("`n") | Where-Object { $_ })
}
function Healthy { try { Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 3 | Out-Null; $true } catch { $false } }
function EnsureService {
  if (Healthy) { return }
  $env:OPENSKYDIVE_LOG_DIR = $svcDir
  $script:service = Start-Process -FilePath $node -ArgumentList @("`"$Checkout\bin\openskydive.js`"", "serve", "--port", "$Port") -PassThru -WindowStyle Hidden
  for ($i = 0; $i -lt 120 -and -not (Healthy); $i++) { Start-Sleep -Milliseconds 500 }
}
function Until([scriptblock]$f, [int]$ms) { $end = (Ms) + $ms; while ((Ms) -lt $end) { $v = & $f; if ($v) { return $v } ; Start-Sleep -Milliseconds 100 }; & $f }
function RunState($offset) { $s = @(Since $offset | Where-Object { $_ -match " agent [0-9a-f-]{36} status \w+" }) | Select-Object -Last 1; if ($s) { [pscustomobject]@{ s = ($s -replace '.* status (\w+).*', '$1'); t = (At $s) } } }
function Titles($procId) { @(App-Windows $procId | ForEach-Object { $_.Current.Name }) }

$prefs = Get-Content "$env:LOCALAPPDATA\OpenSkydive\app-settings.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$prefs.PSObject.Properties.Remove("StoredServicePort")
foreach ($kv in @{ LauncherHotkey = "Ctrl+Alt+Shift+L"; StopHotkey = "Ctrl+Alt+Shift+K"; VoiceKey = "RightAlt"; ListenOnOpen = $true; SpeakReplies = $false }.GetEnumerator()) {
  $prefs | Add-Member -NotePropertyName $kv.Key -NotePropertyValue $kv.Value -Force
}
$CONTROLS = [ordered]@{
  button   = { param($p, $st) Click-StopButton $p $(if ($st -eq "running") { "OpenSkydive Running" } else { "OpenSkydive Command Bar" }) }
  esc      = { param($p, $st) Press-Esc; "Esc" }
  stopkey  = { param($p, $st) Press-Stop; "Ctrl+Alt+Shift+K" }
  menu     = { param($p, $st) Tray-Stop $p }
  collapse = { param($p, $st) Press-Launcher; "Ctrl+Alt+Shift+L" }
  voicekey = { param($p, $st) Press-VoiceKey; "Right Alt tap" }
}
$NA = @{ "running/esc" = "the bar is collapsed into RunBadge, so no OpenSkydive window takes Esc"; "running/collapse" = "the bar is already collapsed into RunBadge" }

function One($state, $control, $rep) {
  EnsureService
  Get-Process CalculatorApp -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Process calc.exe; Start-Sleep -Milliseconds 1500
  $appDir = Join-Path $work "app-$state-$control-$rep"; New-Item -ItemType Directory -Force $appDir | Out-Null
  [IO.File]::WriteAllText((Join-Path $appDir "app-settings.json"), ($prefs | ConvertTo-Json -Depth 20))
  $offset = (Get-Item $svcLog).Length
  $env:OPENSKYDIVE_LOG_DIR = $appDir; $env:OPENSKYDIVE_PORT = "$Port"; $env:OPENSKYDIVE_UPDATE_FEED = "http://127.0.0.1:9/none"
  Remove-Item Env:OPENSKYDIVE_VOICE_FILE -ErrorAction SilentlyContinue
  $argv = if ($state -eq "listening") { @("--allow-multiple", "--show", "voice-mode") } else { @("--allow-multiple", "--run", "`"$TASK`"") }
  $app = Start-Process -FilePath $exe -ArgumentList $argv -PassThru
  $r = [ordered]@{ label = $Label; state = $state; control = $control; rep = $rep; pid = $app.Id }
  if ($state -ne "listening") { $r.runStarted = [bool](Until { $x = RunState $offset; $x -and $x.s -match "acting|thinking" } 30000) }
  else { Start-Sleep -Milliseconds 2500 }
  if ($state -eq "steering") { Press-Launcher }
  if ($state -ne "running") { $r.listening = [bool](Until { Mic-On $exe } 6000) }
  $r.before = @{ mic = (Mic-On $exe); windows = (Titles $app.Id) }
  $t = Ms
  $r.pressed = & $CONTROLS[$control] $app.Id $state
  $off = Until { if (-not (Mic-On $exe)) { Ms } } 4000
  $r.micOffMs = if ($r.before.mic) { if ($off) { $off - $t } else { $null } } else { 0 }
  $micAgain = $false; $end = (Ms) + 6000; while ((Ms) -lt $end) { if (Mic-On $exe) { $micAgain = $true }; Start-Sleep -Milliseconds 150 }
  $lines = Since $offset; $run = RunState $offset
  $final = if ($run -and $run.s -match "^(stopped|done|error)$") { $run } else { $null }
  $toolsAfter = if ($final) { @($lines | Where-Object { $_ -match " tool started " -and (At $_) -gt $final.t }).Count } else { $null }
  $r.after = @{ mic = (Mic-On $exe); micAgain = $micAgain; windows = (Titles $app.Id) }
  $r.run = if ($state -eq "listening") { $null } else { @{ last = $run.s; endMs = $(if ($final) { $final.t - $t } else { $null }); toolsAfter = $toolsAfter } }
  $r.bar = $r.after.windows -contains "OpenSkydive Command Bar"
  if (-not $r.bar) { Press-Launcher } elseif (-not (Mic-On $exe)) { Press-VoiceKey }
  $r.reopened = [bool](Until { Mic-On $exe } 6000)
  Press-Stop; Start-Sleep -Milliseconds 800
  if ($state -ne "listening" -and -not $final) { try { Invoke-RestMethod -Method Post "http://127.0.0.1:$Port/agent/stop" -Body "{}" -ContentType "application/json" | Out-Null } catch {} }
  Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1
  Get-Process CalculatorApp -ErrorAction SilentlyContinue | Stop-Process -Force
  $barWanted = ($control -ne "collapse") -and ($state -ne "running")
  $runOk = if ($state -eq "listening") { $true } elseif ($control -eq "collapse") { -not $final } else { $final -and $final.s -eq "stopped" -and ($final.t - $t) -lt 4000 -and $toolsAfter -eq 0 }
  $r.ok = ($r.micOffMs -ne $null) -and ($r.micOffMs -lt 1500) -and -not $micAgain -and $runOk -and ($r.bar -eq $barWanted) -and $r.reopened -and ($state -eq "running" -or $r.listening)
  $r.log = @($lines | Where-Object { $_ -match "status|voice:|tool started|agent/stop" } | ForEach-Object { $_.Substring(11, [Math]::Min(150, $_.Length - 11)) })
  [pscustomobject]$r
}

$results = @()
foreach ($rep in 1..$Reps) { foreach ($state in "listening", "running", "steering") { foreach ($control in $CONTROLS.Keys) {
  $id = "$state/$control"
  if ($Cases -and -not ($Cases.Split(",") -contains $id)) { continue }
  if ($NA[$id]) { if ($rep -eq 1) { $results += [pscustomobject]@{ label = $Label; state = $state; control = $control; na = $NA[$id] } }; continue }
  $r = One $state $control $rep; $results += $r
  Write-Host ("$Label $id #$rep : " + $(if ($r.ok) { "PASS" } else { "FAIL" }) + " mic-off $($r.micOffMs) ms, run $($r.run.last) $($r.run.endMs) tools-after $($r.run.toolsAfter), bar $($r.bar), reopen $($r.reopened) | $($r.pressed)")
  [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject @($results) -Depth 8), (New-Object Text.UTF8Encoding($false)))
} } }
if ($service) { Stop-Process -Id $service.Id -Force -ErrorAction SilentlyContinue }
