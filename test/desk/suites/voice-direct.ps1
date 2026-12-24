# Voice-direct takes on Windows (plan suites/voice-direct.json), the steps of the voice-direct runner that compared
# main, PR 1 and PR 2 on the test PC: this test's own service (port, log folder, helper pipe), then per take the
# branch harness bench/voice-direct/run.js plays one recorded utterance into the service the way the Windows app
# sends a voice take, with the screen recorded. Shared parts come from lib.ps1. Steps return @{result; note; evidence}.
$script:VoiceSvc = $null

function Get-VoiceOut { $o = Join-Path $script:DeskRoot 'out'; New-Item -ItemType Directory -Force $o | Out-Null; $o }

function Start-VoiceService([string]$Checkout, [int]$Port, [string]$ConfigFile, [string]$AccountFile, [string]$NativeApp, [string]$Node) {
  $out = Get-VoiceOut
  $env:OPENSKYDIVE_PORT = "$Port"; $env:OPENSKYDIVE_ACCOUNT_FILE = $AccountFile; $env:OPENSKYDIVE_LOG_DIR = "$out\logs"
  $env:OPENSKYDIVE_CONFIG = $ConfigFile; $env:OPENSKYDIVE_NATIVE_SOCKET = "\\.\pipe\openskydive-native-desk-$Port"; $env:OPENSKYDIVE_NATIVE_APP = $NativeApp
  $script:VoiceSvc = Start-DeskProcess $Node @("`"$Checkout\bin\openskydive.js`"", 'serve', '--port', "$Port") -WorkingDirectory $Checkout -Hidden -StdOut "$out\service-out.txt" -StdErr "$out\service-err.txt"
  $up = Wait-DeskUntil { try { Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2 | Out-Null; $true } catch { $false } } 30 500
  if (-not $up) { return @{ result = 'void'; note = "service did not answer on $Port"; evidence = "$out\service-err.txt" } }
  $acct = try { Invoke-RestMethod "http://127.0.0.1:$Port/account" -TimeoutSec 10 } catch { $null }
  if (-not $acct.signed_in) { return @{ result = 'void'; note = 'the test account is not signed in: hosted voice and models need it' } }
  @{ result = 'pass'; note = "service on $Port, signed in" }
}

# One take of the corpus, once. The harness closes only the apps the corpus opens that appeared during the take
# (--kill, by process name and new since the take began); consoles and shells are never on that list.
# Notepad takes need a Notepad the helper may type into: an elevated Notepad of another job (this test never closes
# it) makes them fail whatever the code does, so they are skipped and the blocking process named instead.
function Test-VoiceNotepad {
  $script:VoiceBlocked = @(Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { try { $null = $_.Handle; $false } catch { $true } } | ForEach-Object { "$($_.Id) (started $($_.StartTime))" })
  $all = @(Get-Process notepad -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }) -join ','
  @{ result = 'pass'; note = $(if ($script:VoiceBlocked.Count) { "elevated Notepad: $($script:VoiceBlocked -join '; '); Notepad takes are skipped (all Notepad pids: $all)" } else { "no elevated Notepad (Notepad pids: $all)" }) }
}

function Invoke-VoiceTake([string]$Take, [string]$Needs = '', [string]$Harness, [string]$Takes, [int]$Port, [string]$Node, [string]$Ffmpeg, [string]$Close = 'notepad,calculatorapp,mspaint,msedge') {
  if ($Needs -eq 'notepad' -and @($script:VoiceBlocked).Count) { return @{ result = 'skip'; note = "blocked by elevated Notepad $($script:VoiceBlocked -join '; '): not a product failure, not a pass" } }
  $out = Join-Path (Get-VoiceOut) $Take; New-Item -ItemType Directory -Force $out | Out-Null
  Hide-DeskOthers | Out-Null
  $rec = Start-DeskRecording "$out\take.mkv" $Ffmpeg
  Start-Sleep 1
  $log = & $Node "$Harness\bench\voice-direct\run.js" --dir $Takes --port $Port --mode text --engine mars --reps 1 --label desk --only $Take --json "$out\result.json" --kill $Close 2>&1 | Out-String
  [IO.File]::WriteAllText("$out\run.txt", $log, [Text.UTF8Encoding]::new($false))
  Start-Sleep 1; Save-DeskStill "$out\after.png" | Out-Null
  Stop-DeskRecording $rec
  if (-not (Test-Path "$out\result.json")) { return @{ result = 'void'; note = "the harness wrote no result: $(($log -split "`n" | Select-Object -Last 2) -join ' ')"; evidence = "$out\run.txt" } }
  $row = (Get-Content "$out\result.json" -Raw -Encoding UTF8 | ConvertFrom-Json).rows | Select-Object -First 1
  if (-not $row) { return @{ result = 'void'; note = 'the harness result has no row'; evidence = "$out\run.txt" } }
  $what = "heard=$($row.heard) done=$($row.done) asked=$($row.asked) first_response_ms=$($row.first_response_ms) answer: $("$($row.answer)".Substring(0, [Math]::Min(80, "$($row.answer)".Length)))"
  @{ result = $(if ($row.ok) { 'pass' } else { 'fail' }); note = $what; evidence = "$out\result.json" }
}

function Stop-VoiceService { if ($script:VoiceSvc) { Stop-Process -Id $script:VoiceSvc.Id -Force -ErrorAction SilentlyContinue; $script:VoiceSvc = $null }; @{ result = 'pass'; note = 'service stopped' } }
