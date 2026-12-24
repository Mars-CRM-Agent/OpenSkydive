# One voice latency batch on a Windows test PC, as mac-run.sh: for each clip of a make.js manifest, its own service
# (this checkout, the test account file), then a scripted OpenSkydive.exe take playing the clip, until the run ends;
# then the app and the service stop and the logs stay in <Out>\<scenario>-<rep>\. Run it in the interactive session
# (a one-shot Interactive scheduled task) while holding the PC's GUI lock (win-lock). ASCII only: PowerShell 5 reads
# a BOM-less script as the ANSI code page.
#   win-run.ps1 -Manifest m.json -Out dir -Account account.json [-Reps 1] [-Only calc,chain] [-App OpenSkydive.exe]
#     [-Root <checkout whose service runs; default this one>]
param([string]$Manifest, [string]$Out, [string]$Account, [int]$Reps = 1, [string]$Only = "",
      [string]$App = "$env:LOCALAPPDATA\Programs\OpenSkydive\OpenSkydive.exe", [int]$Port = 18898, [int]$Wait = 150,
      [string]$Root = "")
$ErrorActionPreference = "Continue"
$root = if ($Root) { $Root } else { (Resolve-Path "$PSScriptRoot\..\..").Path }
$node = "$env:LOCALAPPDATA\Programs\OpenSkydive\runtime\node.exe"
if (-not (Test-Path $node)) { $node = "node" }
$m = Get-Content $Manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$only = @($Only -split "," | Where-Object { $_ })
New-Item -ItemType Directory -Force $Out | Out-Null
$native = Join-Path (Split-Path $App) "openskydive-native.exe"
if (-not (Test-Path $native)) { $native = "$env:LOCALAPPDATA\Programs\OpenSkydive\openskydive-native.exe" }

function LastAge($log) {
  $line = Get-Content $log -Encoding UTF8 -ErrorAction SilentlyContinue | Where-Object { $_ -match " (agent|voice:|tts:) " } | Select-Object -Last 1
  if (-not $line) { return 0 }
  try { return ((Get-Date).ToUniversalTime() - [DateTime]::Parse($line.Substring(0, 24)).ToUniversalTime()).TotalSeconds } catch { return 0 }
}

for ($rep = 1; $rep -le $Reps; $rep++) { foreach ($s in $m.scenarios) {
  if ($only.Count -and -not ($only -contains $s.id)) { continue }
  $d = Join-Path $Out "$($s.id)-$rep"; Remove-Item -Recurse -Force $d -ErrorAction SilentlyContinue; New-Item -ItemType Directory $d | Out-Null
  Copy-Item $Account "$d\account.json"
  Set-Content "$d\config.json" '{"agent":{"decider":"local","provider":"openskydive-cloud"}}' -Encoding ASCII
  $env:OPENSKYDIVE_PORT = "$Port"; $env:OPENSKYDIVE_LOG_DIR = $d; $env:OPENSKYDIVE_CONFIG = "$d\config.json"
  $env:OPENSKYDIVE_ACCOUNT_FILE = "$d\account.json"; $env:OPENSKYDIVE_NATIVE_APP = $native
  $env:OPENSKYDIVE_NATIVE_SOCKET = "\\.\pipe\openskydive-native-voicelat"
  $svc = Start-Process -FilePath $node -ArgumentList "$root\bin\openskydive.js","serve","--port","$Port" -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput "$d\serve.out" -RedirectStandardError "$d\serve.err"
  for ($i = 0; $i -lt 80; $i++) { try { Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 1 | Out-Null; break } catch { Start-Sleep -Milliseconds 250 } }
  (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ") | Set-Content "$d\launched" -Encoding ASCII
  $env:OPENSKYDIVE_VOICE_FILE = $s.file
  $t0 = Get-Date
  $appProc = Start-Process -FilePath $App -ArgumentList "--voice","--allow-multiple" -PassThru
  Remove-Item Env:OPENSKYDIVE_VOICE_FILE
  $len = [Math]::Ceiling([double]$s.length)
  while (((Get-Date) - $t0).TotalSeconds -lt $Wait) {
    Start-Sleep -Seconds 1
    if (((Get-Date) - $t0).TotalSeconds -lt $len + 5) { continue }
    if (-not (Select-String -Path "$d\openskydive.log" -Pattern "agent .* status (done|failed|stopped)" -Quiet -ErrorAction SilentlyContinue)) { continue }
    if ((LastAge "$d\openskydive.log") -ge 15) { break }
  }
  Stop-Process -Id $appProc.Id -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1
  Stop-Process -Id $svc.Id -Force -ErrorAction SilentlyContinue
  Get-Process openskydive-native -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -gt $t0 } | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-Item "$d\account.json" -Force -ErrorAction SilentlyContinue
  "{0}-{1}: {2:n0} s" -f $s.id, $rep, ((Get-Date) - $t0).TotalSeconds
} }
