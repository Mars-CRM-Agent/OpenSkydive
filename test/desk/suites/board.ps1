# Screen-board takes on Windows (plan suites/board-draw.json), the steps of the screen-board session script that ran
# the PR #154 Windows rounds: this test's own service, page server and Edge profile; per take the branch app is
# started with the sentence, the screen is recorded and a still taken once the answer is in. Shared parts (children,
# windows, stills, recording, OCR, cleanup) come from lib.ps1. Every step returns @{result; note; evidence}.
$script:BoardSvc = $null; $script:BoardModel = ''; $script:BoardEdge = [IntPtr]::Zero

function Get-BoardOut { $o = Join-Path $script:DeskRoot 'out'; New-Item -ItemType Directory -Force $o | Out-Null; $o }

function Start-BoardPages([string]$Checkout, [string]$Pages, [int]$PagePort) {
  $proc = Start-DeskProcess 'node' @("`"$PSScriptRoot\board-pages.js`"", "`"$Checkout\$Pages`"", "$PagePort") -Hidden
  $up = Wait-DeskUntil { try { Invoke-WebRequest "http://127.0.0.1:$PagePort/geometry.html" -UseBasicParsing -TimeoutSec 2 | Out-Null; $true } catch { $false } } 15
  if ($up) { @{ result = 'pass'; note = "pages on $PagePort (pid $($proc.Id))" } } else { @{ result = 'void'; note = "page server did not answer on $PagePort" } }
}

function Start-BoardService([string]$Checkout, [string]$Model, [int]$Port, [string]$ConfigDir, [string]$AccountFile) {
  if ($script:BoardSvc) { Stop-Process -Id $script:BoardSvc.Id -Force -ErrorAction SilentlyContinue; Start-Sleep 1 }
  $out = Get-BoardOut
  $env:OPENSKYDIVE_CONFIG = "$ConfigDir\config-$Model.json"; $env:OPENSKYDIVE_BOARD_DUMP = "$out\dump"; $env:OPENSKYDIVE_ACCOUNT_FILE = $AccountFile
  $script:BoardSvc = Start-DeskProcess 'node' @("`"$Checkout\bin\openskydive.js`"", 'serve', '--port', "$Port") -WorkingDirectory $Checkout -Hidden -StdOut "$out\service-$Model.log" -StdErr "$out\service-$Model.err"
  $up = Wait-DeskUntil { try { Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2 | Out-Null; $true } catch { $false } } 30 500
  if (-not $up) { return @{ result = 'void'; note = "service did not answer on $Port"; evidence = "$out\service-$Model.err" } }
  try { Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Port/agent" -ContentType 'application/json' -Body '{"instruction":"clear"}' -TimeoutSec 30 | Out-Null } catch { }
  $acct = try { Invoke-RestMethod "http://127.0.0.1:$Port/account" -TimeoutSec 10 } catch { $null }
  $script:BoardModel = $Model
  @{ result = 'pass'; note = "service $Model on $Port, signed in: $($acct.signed_in)" }
}

# This test's own Edge (its own profile folder): another session's Edge window is never taken.
function Open-BoardPage([string]$Page, [int]$PagePort, [string]$EdgeDir) {
  Close-BoardPage $EdgeDir | Out-Null
  Start-DeskProcess 'msedge' @("--user-data-dir=`"$EdgeDir`"", '--no-first-run', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--force-device-scale-factor=0.85', '--window-position=0,0', '--window-size=1280,672', "--app=http://127.0.0.1:$PagePort/$Page.html") | Out-Null
  $mine = { @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*$EdgeDir*" } | ForEach-Object { [int]$_.ProcessId }) }
  [void](Wait-DeskUntil { (& $mine).Count -gt 0 } 10)
  $script:BoardEdge = Find-DeskWindow (& $mine) 10
  if ($script:BoardEdge -ne [IntPtr]::Zero) { Set-DeskFront $script:BoardEdge -Topmost }
  Start-Sleep 2
  $script:BoardEdge
}
function Close-BoardPage([string]$EdgeDir) {
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*$EdgeDir*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  $script:BoardEdge = [IntPtr]::Zero
}

# One take: page up, recording on, the app asked to wipe then say the sentence 8 s later (a cold bar may send its
# first request twice, a known Windows issue), the answer awaited, a still, the take's extra move, recording off.
function Invoke-BoardTake([string]$Take, [string]$Page, [string]$Sentence, [string]$Then = '', [string]$Extra = '',
                          [string]$Checkout, [int]$Port, [int]$PagePort, [string]$EdgeDir, [string]$Ffmpeg, [int]$WaitS = 160) {
  $out = Join-Path (Get-BoardOut) $Take; New-Item -ItemType Directory -Force $out | Out-Null
  $app = "$Checkout\app-win\build\OpenSkydive.exe"
  Get-Process OpenSkydive -ErrorAction SilentlyContinue | Where-Object Path -eq $app | Stop-Process -Force
  Hide-DeskOthers | Out-Null
  $edge = Open-BoardPage $Page $PagePort $EdgeDir
  if ($edge -eq [IntPtr]::Zero) { return @{ result = 'void'; note = "this test's Edge window did not open" } }
  $ev = Start-DeskProcess 'curl.exe' @('-sN', "http://127.0.0.1:$Port/events") -Hidden -StdOut "$out\events.txt"
  $rec = Start-DeskRecording "$out\take.mkv" $Ffmpeg
  Start-Sleep 1.5
  $launch = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() + 7000; "$launch" | Out-File "$out\launch.ms" -Encoding ascii
  $later = "8:$Sentence"
  if ($Then) { $tt = $Then.Split(':', 2); $later += "|$([int]$tt[0] + 8):$($tt[1])" }
  $env:OPENSKYDIVE_PORT = "$Port"; $env:OPENSKYDIVE_LOG_DIR = "$script:DeskRoot\applog"; $env:OPENSKYDIVE_UPDATE_FEED = 'http://127.0.0.1:9/none'
  Start-DeskProcess $app @('--allow-multiple', '--run', '擦掉', '--then', "`"$later`"") | Out-Null
  & node "$Checkout\bench\board\wait-final.js" "$out\events.txt" $launch $WaitS
  $answered = ($LASTEXITCODE -eq 0)
  Start-Sleep 4; Save-DeskStill "$out\drawn.png" | Out-Null
  if ($Extra -eq 'front') {
    Close-DeskWindow $edge
    $ex = Start-DeskProcess 'explorer.exe' @("`"$env:USERPROFILE\Documents`"")
    Start-Sleep 2.5; Save-DeskStill "$out\other-front.png" | Out-Null
    (New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationURL -like '*Documents*' -and $_.HWND } | Select-Object -Last 1 | ForEach-Object { $_.Quit() }
    Start-Sleep 0.5; Set-DeskFront $edge -Topmost; Start-Sleep 2; Save-DeskStill "$out\edge-back.png" | Out-Null
  }
  if ($Extra -eq 'scroll') {
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(760, 330); Start-Sleep 0.5
    Send-BoardWheel -10; Start-Sleep 1.5; Save-DeskStill "$out\scroll-10.png" | Out-Null
    Send-BoardWheel -120; Start-Sleep 2; Save-DeskStill "$out\scroll-130.png" | Out-Null
  }
  if ($Extra -eq 'move') { [void][DeskWin]::SetWindowPos($edge, [IntPtr]::Zero, 40, 30, 1240, 640, 0x14); Start-Sleep 2; Save-DeskStill "$out\moved.png" | Out-Null }
  if ($Then) { Start-Sleep ([int]$Then.Split(':')[0] + 4); Save-DeskStill "$out\after-then.png" | Out-Null }
  Start-Sleep 2
  Stop-DeskRecording $rec
  Stop-Process -Id $ev.Id -Force -ErrorAction SilentlyContinue
  Get-Process OpenSkydive -ErrorAction SilentlyContinue | Where-Object Path -eq $app | Stop-Process -Force
  if (-not $answered) { return @{ result = 'void'; note = "no answer within $WaitS s"; evidence = "$out\drawn.png" } }
  # Answers and placement are judged afterwards (Measure-BoardTakes, compare.js): the take itself only ran.
  @{ result = 'done'; note = 'answered; judged by the scoring step'; evidence = "$out\drawn.png" }
}

if (-not ('BoardWheel' -as [type])) { Add-Type 'using System; using System.Runtime.InteropServices; public static class BoardWheel { [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, IntPtr e); }' }
function Send-BoardWheel([int]$Delta) { [BoardWheel]::mouse_event(0x0800, 0, 0, $Delta, [IntPtr]::Zero) }

function Stop-BoardService { if ($script:BoardSvc) { Stop-Process -Id $script:BoardSvc.Id -Force -ErrorAction SilentlyContinue; $script:BoardSvc = $null }; @{ result = 'pass'; note = 'service stopped' } }

# Scoring without the desktop: the branch's own scripts over the takes (answers against answers.json, placement and
# figure checks). Writes score.json and figures.jsonl beside the takes.
function Measure-BoardTakes([string]$Checkout) {
  $out = Get-BoardOut
  $score = & node "$Checkout\bench\board\live-score.js" $out 'win' 2>&1 | Out-String
  [IO.File]::WriteAllText("$out\score.txt", $score, [Text.UTF8Encoding]::new($false))
  $figs = & node "$Checkout\bench\board\figure-check.js" $out 2>&1 | Out-String
  [IO.File]::WriteAllText("$out\figures.jsonl", $figs, [Text.UTF8Encoding]::new($false))
  @{ result = 'pass'; note = "scored: $(($score -split "`n").Count) lines, figure check $(($figs -split "`n" | Where-Object { $_ -like '{*' }).Count) takes"; evidence = "$out\score.txt" }
}
