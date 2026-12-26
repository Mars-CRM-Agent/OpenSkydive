# Spoken exits end to end on Windows (the counterpart of mac.js). Run it on the ROG inside win-lock, as an
# interactive scheduled task. One service of the build's own checkout runs on -Port for the whole run (the app adopts a
# healthy service it finds there), so an on-device speech model loads once: a first, uncounted take warms it. Per case:
# the build's OpenSkydive.exe in voice mode (--show voice-mode) fed one timeline WAV from OPENSKYDIVE_VOICE_FILE (the
# case's takes with their silences, made by clips.js) and a watcher of that process's visible windows. Judged like
# mac.js: the exit answered without a model, the bar gone and staying gone, the take after it never heard, the run
# stopped, the app quitting only for "quit OpenSkydive", and nothing of the app left after its own Quit (other cases
# end it with Stop-Process; their leftovers are killed and listed, not judged).
#   powershell -File win.ps1 -Checkout C:\src\osd-exit -Label after -Clips C:\src\clips -Out r.json `
#     -Engine local:x-asr-zh-en -VoiceDir C:\src\voice
param(
  [Parameter(Mandatory)] [string] $Checkout, [Parameter(Mandatory)] [string] $Clips, [Parameter(Mandatory)] [string] $Out,
  [string] $Label = "run", [int] $Port = 18941, [int] $Reps = 3, [string] $Cases = "",
  # A speech engine other than the signed-in default, e.g. local:x-asr-zh-en with -VoiceDir holding that model
  [string] $Engine = "", [string] $VoiceDir = "", [int] $FirstRep = 1,
  # Tasks run on stub-planner.js (wins.ps1 Use-StubPlanner) instead of the account's model: for a machine signed out
  [switch] $StubPlanner, [int] $GpuLimit = 64
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "wins.ps1")
$manifest = Get-Content (Join-Path $Clips "manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$exe = Join-Path $Checkout "app-win\build\OpenSkydive.exe"
# The system node, as the app uses: a service on the installed app's runtime\node.exe is ended within about 20 s
# whenever an installer's Restart Manager session checks that file (seen on the ROG, 2026-12-24).
$node = (Get-Command node.exe -ErrorAction Stop).Source
$work = Join-Path $env:TEMP "osd-voice-exit-$Label"; Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
$svcDir = Join-Path $work "svc"; New-Item -ItemType Directory -Force $svcDir | Out-Null
$svcLog = Join-Path $svcDir "openskydive.log"
function Ms($d) { [long]([DateTimeOffset]$d).ToUnixTimeMilliseconds() }
function At($line) { Ms ([DateTime]::Parse($line.Split(" ")[0]).ToUniversalTime()) }
function Apps { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($Checkout, "OrdinalIgnoreCase") }) }
function Since($offset) {
  $fs = [IO.File]::Open($svcLog, "Open", "Read", "ReadWrite"); [void]$fs.Seek($offset, 0)
  $t = (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd(); $fs.Close(); @($t.Split("`n") | Where-Object { $_ })
}

$env:OPENSKYDIVE_LOG_DIR = $svcDir
if ($VoiceDir) { $env:OPENSKYDIVE_VOICE_DIR = $VoiceDir }
function Healthy { try { Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 3 | Out-Null; $true } catch { $false } }
# One service for the whole run, so the speech model loads once; started again if it went away.
function EnsureService {
  if (Healthy) { return }
  $env:OPENSKYDIVE_LOG_DIR = $svcDir
  if ($StubPlanner -and -not $script:stub) { $script:stub = Use-StubPlanner $node ($Port + 1) $svcDir }
  $script:service = Start-Process -FilePath $node -ArgumentList @("`"$Checkout\bin\openskydive.js`"", "serve", "--port", "$Port") -PassThru -WindowStyle Hidden
  for ($i = 0; $i -lt 120 -and -not (Healthy); $i++) { Start-Sleep -Milliseconds 500 }
}
Assert-PortFree $Port
EnsureService
$prefs = Get-Content "$env:LOCALAPPDATA\OpenSkydive\app-settings.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$prefs.PSObject.Properties.Remove("StoredServicePort") # else the copy may talk to another tab's service
if ($Engine) { $prefs.SpeechEngine = $Engine }

function RunCase($c, $rep) {
  EnsureService
  Get-Process CalculatorApp -ErrorAction SilentlyContinue | Stop-Process -Force
  # what a mistaken "退出" as a task would act on: harmless; the stub planner acts on nothing, so no extra window then
  if (-not $StubPlanner) { Start-Process calc.exe; Start-Sleep -Milliseconds 1500 }
  $appDir = Join-Path $work "app-$($c.id)-$rep"; New-Item -ItemType Directory -Force $appDir | Out-Null
  $prefs.SpeakReplies = [bool]$c.speak
  [IO.File]::WriteAllText((Join-Path $appDir "app-settings.json"), ($prefs | ConvertTo-Json -Depth 20))
  $offset = (Get-Item $svcLog).Length
  $env:OPENSKYDIVE_LOG_DIR = $appDir; $env:OPENSKYDIVE_PORT = "$Port"; $env:OPENSKYDIVE_VOICE_FILE = Join-Path $Clips $c.file
  $env:OPENSKYDIVE_UPDATE_FEED = "http://127.0.0.1:9/none" # no "update ready" toast in the window list
  $t0 = Ms (Get-Date)
  $app = Start-Process -FilePath $exe -ArgumentList @("--allow-multiple", "--show", "voice-mode") -PassThru
  $watch = @(); $lines = @(); $last = ""; $deadline = $t0 + 1000 * ($c.seconds + 30)
  while ((Ms (Get-Date)) -lt $deadline) {
    $now = Ms (Get-Date)
    $w = if ($app.HasExited) { @() } else { [Wins]::Of([uint32]$app.Id) }
    $s = ($w | Sort-Object) -join ";"
    if ($s -ne $last) { $watch += [pscustomobject]@{ t = $now; windows = @($w) }; $last = $s }
    $lines = Since $offset
    $exit = $lines | Where-Object { $_ -match "agent intent ignored by command \(exit" } | Select-Object -First 1
    if ($c.expect -eq "app" -and $exit -and $app.HasExited) { break }
    if ($exit -and ($now - (At $exit)) -gt 8000) { break }
    if ($c.expect -eq "task" -and ($lines | Where-Object { $_ -match " status (done|error|stopped)\b" })) { break }
    if (-not $exit -and ($now - $t0) -gt 1000 * ($c.firstWords / 1000 + 35)) { break }
    Start-Sleep -Milliseconds 50
  }
  $alive = -not $app.HasExited
  if ($alive) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
  $left = @(Apps | ForEach-Object { "$($_.Name) $($_.ProcessId)" })
  Apps | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-Process CalculatorApp -ErrorAction SilentlyContinue | Stop-Process -Force # the one this case opened: other tests need the desktop
  $crash = Join-Path $appDir "crash.log"
  [pscustomobject]@{ label = $Label; case = $c.id; rep = $rep; expect = $c.expect; t0 = $t0; alive = $alive; residue = $left
    watch = $watch; log = @($lines); app = @(if (Test-Path $crash) { [IO.File]::ReadAllLines($crash, [Text.Encoding]::UTF8) | Where-Object { $_ -match "voice:" } }) }
}

# Warms the speech model; not counted. A warm-up that heard nothing, a copy that died, or a service that went away
# means every case would wait out its time for nothing (two such batches held the desktop 10 and 25 min): stop here.
$warm = RunCase $manifest[0] 0
$why = if (-not (Healthy)) { "the service on port $Port is gone" } elseif (-not $warm.alive -and $warm.expect -ne "app") { "the app exited during the warm-up" } elseif (-not @($warm.log | Where-Object { $_ -match "voice:" }).Count) { "the warm-up left no speech in the service log" }
if ($why) {
  Write-Host "ABORT: $why; no case run"
  [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject @{ aborted = $why; warmup = $warm } -Depth 8), (New-Object Text.UTF8Encoding($false)))
  if ($service) { Stop-Process -Id $service.Id -Force -ErrorAction SilentlyContinue }; if ($stub) { Stop-Process -Id $stub.Id -Force -ErrorAction SilentlyContinue }
  exit 3
}
$results = @()
foreach ($rep in $FirstRep..($FirstRep + $Reps - 1)) {
  foreach ($c in $manifest) {
    if ($gpuStop) { continue }
    $gpu = Gpu-Apps; if ($gpu -ge $GpuLimit) { $gpuStop = $true; Write-Host "STOP: $gpu processes on the GPU (limit $GpuLimit), no more windows opened"; continue }
    if ($Cases -and -not ($Cases.Split(",") -contains $c.id)) { continue }
    if ($c.offline) { continue } # needs its own service with a closed cloud address: covered on macOS
    $r = RunCase $c $rep
    $results += $r
    Write-Host "$Label $($c.id) #$rep alive=$($r.alive) windows=$($r.watch.Count) lines=$($r.log.Count)"
    [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject @($results) -Depth 8), (New-Object Text.UTF8Encoding($false)))
  }
}
Stop-Process -Id $service.Id -Force -ErrorAction SilentlyContinue
if ($stub) { Stop-Process -Id $stub.Id -Force -ErrorAction SilentlyContinue }
