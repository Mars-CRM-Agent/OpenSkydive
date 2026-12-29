# Runs one batch of a desk test plan on Windows (docs/desk-tests.md). The Mac side (test/desk/run.js) copies the
# library, the suite's step script and the batch file here and calls this in one of four modes:
#   run       in the interactive session, under the desktop lock: preflight, setup, steps, teardown, cleanup
#   stop      after a timeout, in the interactive session: stops what the run started and shows hidden windows again
#   selftest  in session 0 (no desktop): children started through the library are all gone after the cleanup and
#             this script returns by itself
#   check     in session 0: parses the scripts and reads the plan's saved stills with Windows OCR
# It never calls exit (win-ps --interactive wraps it in & { }): the outcome is in result.json and the event lines.
param([string]$Batch, [string]$Mode = 'run', [string]$Dir = '')
. "$PSScriptRoot\lib.ps1"
$cfg = if ($Batch) { Get-Content $Batch -Raw -Encoding UTF8 | ConvertFrom-Json } else { $null }
# git as the desktop task sees it: its PATH may lack git, and a checkout made over SSH has another owner.
function Invoke-DeskGit([string]$Repo) {
  $gitExe = (Get-Command git -ErrorAction SilentlyContinue).Source
  if (-not $gitExe) { $gitExe = @("$env:ProgramFiles\Git\cmd\git.exe", "$env:ProgramFiles\Git\bin\git.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
  if (-not $gitExe) { return "(no git found)" }
  $said = & $gitExe -c safe.directory=* -C $Repo @args 2>&1
  "$(@($said) -join " ")".Trim()
}
function ConvertTo-DeskArgs($obj) { $table = @{}; if ($obj) { foreach ($p in $obj.PSObject.Properties) { $table[$p.Name] = $p.Value } }; $table }

function Invoke-DeskStep($step, [string]$kind) {
  Write-DeskEvent @{ seq = $step.seq; name = $step.name; kind = $kind; state = 'start' }
  $left = Get-DeskLeft
  if ($left -lt [int]$step.max_s) {
    Write-DeskEvent @{ seq = $step.seq; name = $step.name; kind = $kind; state = 'end'; result = 'void'; note = "not started: $left s left in the batch, the step may take $($step.max_s) s" }
    return 'void'
  }
  $t0 = Get-Date
  $named = ConvertTo-DeskArgs $step.args
  try { $out = & $step.call @named } catch { $out = @{ result = 'void'; note = "step threw: $($_.Exception.Message)" } }
  if ($out -is [array]) { $out = $out[-1] }
  if (-not ($out -is [hashtable])) { $out = @{ result = 'done'; note = "$out" } }
  $secs = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)
  if ($secs -gt [int]$step.max_s) { $out.note = "$($out.note) (took $secs s, limit $($step.max_s) s)".Trim() }
  Write-DeskEvent @{ seq = $step.seq; name = $step.name; kind = $kind; state = 'end'; result = $out.result; note = $out.note; evidence = $out.evidence; secs = $secs }
  $out.result
}

function Test-DeskPreflight($spec) {
  $notes = @()
  $mem = Get-DeskMemory; $notes += "memory free $($mem.free_gib) of $($mem.total_gib) GiB"
  if ($spec.min_free_gib -and $mem.free_gib -lt [double]$spec.min_free_gib) { return @{ ok = $false; note = "only $($mem.free_gib) GiB free, needs $($spec.min_free_gib)" } }
  foreach ($pat in @($spec.leftovers)) {
    if (-not $pat) { continue }
    $left = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like $pat -and $_.ProcessId -ne $PID -and $_.CommandLine -notlike '*entry.ps1*' })
    foreach ($proc in $left) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }
    if ($left.Count) { $notes += "closed $($left.Count) leftovers of this test ($pat)" }
  }
  if ($spec.build) {
    $head = (Invoke-DeskGit $spec.build.checkout rev-parse HEAD)
    if ("$head".Trim() -notlike "$($spec.build.sha)*") { return @{ ok = $false; note = "checkout is at $head, the plan wants $($spec.build.sha)" } }
    if ($spec.build.exe) {
      $made = (Get-Item $spec.build.exe -ErrorAction SilentlyContinue).LastWriteTime
      # The newest commit that changed the app's sources (build.source), or the head commit when none is named.
      $scope = if ($spec.build.source) { @('--', $spec.build.source) } else { @() }
      $commit = [DateTime]::Parse((Invoke-DeskGit $spec.build.checkout log -1 --format=%cI @scope))
      if (-not $made -or $made -lt $commit) { return @{ ok = $false; note = "build $($spec.build.exe) is older than its commit ($made < $commit)" } }
    }
    $notes += "build at $("$head".Substring(0, 8))"
  }
  @{ ok = $true; note = ($notes -join '; ') }
}

# The visible check runs after other jobs' windows are hidden and setup has run, since the window it opens may need
# a server that setup starts.
function Test-DeskVisible($spec) {
  if ($spec.visible) {
    $shown = ConvertTo-DeskArgs $spec.visible.args
    $vis = & $spec.visible.call @shown
    $still = Save-DeskStill "$script:DeskDir\preflight.png"
    $seen = Test-DeskText $still $spec.visible.text
    $closing = ConvertTo-DeskArgs $spec.visible.close_args
    if ($spec.visible.close) { & $spec.visible.close @closing | Out-Null }
    if (-not $seen.ok) { return @{ ok = $false; note = "'$($spec.visible.text)' is not on screen; OCR read: $($seen.head)"; evidence = $still } }
    return @{ ok = $true; note = "'$($spec.visible.text)' is on screen"; evidence = $still }
  }
  @{ ok = $true; note = 'no visible check' }
}

switch ($Mode) {
  'run' {
    Initialize-Desk $cfg.dir ([int]$cfg.limit_s)
    . (Join-Path $PSScriptRoot $cfg.script)
    $results = @{}
    Write-DeskEvent @{ state = 'batch'; note = "batch of $(@($cfg.steps).Count) steps, limit $($cfg.limit_s) s" }
    try {
      $pre = if ($cfg.desktop) { Test-DeskPreflight $cfg.preflight } else { @{ ok = $true; note = "no desktop: session 0, no lock" } }
      Write-DeskEvent @{ state = 'preflight'; result = $(if ($pre.ok) { 'pass' } else { 'void' }); note = $pre.note; evidence = $pre.evidence }
      if ($pre.ok) {
        if ($cfg.desktop) { $hid = Hide-DeskOthers; Write-DeskLog "hid $hid windows of other jobs" }
        $ready = $true
        foreach ($st in @($cfg.setup)) { if ($st -and (Invoke-DeskStep $st 'setup') -notin @('pass', 'done')) { $ready = $false; break } }
        $why = 'setup did not finish'
        if ($ready -and $cfg.desktop) {
          $vis = Test-DeskVisible $cfg.preflight
          Write-DeskEvent @{ state = 'preflight'; result = $(if ($vis.ok) { 'pass' } else { 'void' }); note = $vis.note; evidence = $vis.evidence }
          if (-not $vis.ok) { $ready = $false; $why = "preflight: $($vis.note)" }
        }
        foreach ($st in @($cfg.steps)) {
          if (-not $st) { continue }
          if (-not $ready) { Write-DeskEvent @{ seq = $st.seq; name = $st.name; state = 'end'; result = 'void'; note = $why }; $results[$st.name] = 'void'; continue }
          $results[$st.name] = Invoke-DeskStep $st 'step'
          if ($results[$st.name] -eq 'fail' -and -not $st.optional) { $ready = $false }
        }
      } else {
        foreach ($st in @($cfg.steps)) { if ($st) { Write-DeskEvent @{ seq = $st.seq; name = $st.name; state = 'end'; result = 'void'; note = "preflight: $($pre.note)" }; $results[$st.name] = 'void' } }
      }
    } finally {
      foreach ($st in @($cfg.teardown)) { if ($st) { Invoke-DeskStep $st 'teardown' | Out-Null } }
      $stopped = Stop-DeskOwned; $shown = Restore-DeskWindows
      Write-DeskEvent @{ state = 'cleanup'; note = "stopped $stopped processes this run started, showed $shown windows again" }
      ConvertTo-Json -InputObject $results -Compress | Out-File "$script:DeskDir\result.json" -Encoding utf8
      "desk batch done: $(ConvertTo-Json -InputObject $results -Compress)"
    }
  }
  'stop' {
    Initialize-Desk $Dir 60
    $jobs = Get-ChildItem "$env:TEMP\win-ps-jobs\*.ps1" -ErrorAction SilentlyContinue | Where-Object { (Get-Content $_.FullName -Raw) -like "*$Dir*" -and (Get-Content $_.FullName -Raw) -notlike '*-Mode stop*' }
    foreach ($job in $jobs) { Stop-ScheduledTask -TaskName $job.BaseName -ErrorAction SilentlyContinue }
    "desk stop: tasks $(@($jobs).Count), stopped $(Stop-DeskOwned) processes, showed $(Restore-DeskWindows) windows"
  }
  'selftest' {
    Initialize-Desk (Join-Path $env:TEMP "desk-selftest-$PID") 60
    $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
    'require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); setInterval(() => {}, 1000);' | Out-File "$script:DeskDir\kid.js" -Encoding ascii
    $kid = Start-DeskProcess $nodeExe @("`"$script:DeskDir\kid.js`"") -Hidden
    Start-Sleep 2
    $tree = Get-DeskTree @($kid.Id)
    $stopped = Stop-DeskOwned; Start-Sleep 1
    $alive = @($tree | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    "desk selftest: started $($tree.Count) processes (child and grandchild), stopped $stopped, alive after cleanup $($alive.Count)"
    if ($alive.Count -eq 0 -and $tree.Count -ge 2) { 'desk selftest ok' } else { 'desk selftest FAILED' }
    Remove-Item -Recurse -Force $script:DeskDir -ErrorAction SilentlyContinue
  }
  'check' {
    $bad = 0
    foreach ($ps in Get-ChildItem $PSScriptRoot -Recurse -Filter *.ps1) {
      $errs = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($ps.FullName, [ref]$null, [ref]$errs)
      foreach ($e in $errs) { "parse ${ps}: line $($e.Extent.StartLineNumber): $($e.Message)"; $bad++ }
    }
    foreach ($fx in @($cfg.stills)) {
      if (-not $fx) { continue }
      $stillPath = if ([IO.Path]::IsPathRooted($fx.png)) { $fx.png } else { Join-Path $PSScriptRoot $fx.png }
      $seen = Test-DeskText $stillPath $fx.text
      "ocr $($fx.png): '$($fx.text)' $(if ($seen.ok) { 'found' } else { 'NOT found' }) ($($seen.lines) lines: $($seen.head))"
      if (-not $seen.ok) { $bad++ }
    }
    "desk check: $bad problems"
  }
}
