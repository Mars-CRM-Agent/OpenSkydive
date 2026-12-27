# Body of the ROG run of bench/pen-win/pauses.js (Windows PowerShell 5, interactive session). The
# runner puts $cfg and the C# classes (OsdBench, one OsdPen_<tag> per pause setting) in front of it.
# It opens its own Paint (and Edge) windows, draws, checks every tile, closes only what it opened.
Add-Type -AssemblyName System.Drawing, UIAutomationClient, UIAutomationTypes
$pen0 = [type]"OsdPen_$($cfg.settings[0].tag)"
[void]$pen0::SetProcessDpiAwarenessContext([IntPtr](-4)); [void]$pen0::timeBeginPeriod(1)
$out = 'D:\src\osd-pen-bench'; New-Item -ItemType Directory -Force $out | Out-Null
Get-ChildItem $out -ea 0 | ? { $_.Extension -in '.png', '.log', '.txt' } | Remove-Item -Force
$clock = [Diagnostics.Stopwatch]::StartNew() # the run stops starting new work after $cfg.budgetS seconds
function Log($m) { Add-Content (Join-Path $out 'progress.log') "$([int]$clock.Elapsed.TotalSeconds)s $m" }
function Late { $clock.Elapsed.TotalSeconds -gt $cfg.budgetS }
Log 'start'
$fails = 0
$res = [ordered]@{ passed = @{}; out = $out; tiles = @(); e2e = @(); edge = $null; notes = @() }
$noSave = -join [char[]](0x4E0D, 0x4FDD, 0x5B58)

function GpuProcs { try { @((Get-Counter '\GPU Engine(*)\Utilization Percentage' -ea Stop).CounterSamples | % { ($_.InstanceName -split '_')[1] } | sort -Unique).Count } catch { -1 } }
function Pids($name) { [uint32[]]@(Get-Process $name -ea 0 | % { $_.Id }) }
function Open-Win($name, [scriptblock]$start, $match) {
  $p0 = Pids $name; $w0 = @(if ($p0.Count) { [OsdBench]::Windows($p0) })
  & $start
  for ($t = 0; $t -lt 80; $t++) { Start-Sleep -Milliseconds 250; $p = Pids $name
    if ($p.Count) { $new = @([OsdBench]::Windows($p) | ? { $w0 -notcontains $_ -and (Get-Title $_) -match $match })
      if ($new.Count) { $h = $new[0]; $id = [OsdBench]::Pid($h); return @{ h = $h; pid = $id; newProc = $p0 -notcontains $id } } } }
  throw "no new $name window"
}
Add-Type -Namespace OsdT -Name W -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);'
function Get-Title($h) { $sb = New-Object Text.StringBuilder 256; [void][OsdT.W]::GetWindowText($h, $sb, 256); $sb.ToString() }
function Close-Paint($w) {
  if ($w.newProc) { Stop-Process -Id $w.pid -Force -ea 0; Start-Sleep -Milliseconds 500 }
  else {
    [void][OsdBench]::PostMessage($w.h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
    for ($t = 0; $t -lt 24 -and [OsdBench]::IsWindow($w.h); $t++) { Start-Sleep -Milliseconds 250
      try { $root = [Windows.Automation.AutomationElement]::FromHandle($w.h)
        $cond = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
        foreach ($b in $root.FindAll([Windows.Automation.TreeScope]::Descendants, $cond)) {
          if ($b.Current.Name -eq $noSave -or $b.Current.Name -match "Don.t save") { $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); break } } } catch { } }
  }
  if ([OsdBench]::IsWindow($w.h)) { $res.notes += "Paint window $($w.h) did not close" }
}
# Maximize, raise, find the white canvas: screen rectangle {x, y, w, h} inset by 6 px, and the frame.
# A new window can still be drawing its first frame (or show only a small white patch): look up to 4 times, keep the last frame when none shows a canvas.
function Prepare($w, $pen) {
  for ($k = 1; $k -le 4; $k++) {
    [void][OsdBench]::ShowWindow($w.h, 3); [void]$pen::Raise($w.h); Start-Sleep -Milliseconds (1200 * $k)
    $f = $pen::Frame($w.h); $bmp = [OsdBench]::Grab($f.L, $f.T, $f.Rt - $f.L, $f.B - $f.T); $box = [OsdBench]::WhiteBox($bmp)
    if ($box -and ($box[2] - 12 -lt $cfg.tile.width -or $box[3] - 12 -lt $cfg.tile.height)) { $small = "$($box[2])x$($box[3])"; $box = $null }
    if (-not $box -and $k -eq 4) { $bmp.Save((Join-Path $out "nocanvas-$($w.h).png")) }; $bmp.Dispose(); if ($box) { break } }
  if (-not $box) { throw "no white canvas found, largest white $small (frame saved as nocanvas-$($w.h).png)" }
  @{ x = $f.L + $box[0] + 6; y = $f.T + $box[1] + 6; w = $box[2] - 12; h = $box[3] - 12; f = $f }
}
function Shot($c, $name) { $b = [OsdBench]::Grab($c.x, $c.y, $c.w, $c.h); $b.Save((Join-Path $out "$name.png")); $b.Dispose() }
function Xy($l, $ox, $oy) { ,[int[]]@(foreach ($p in $l) { [int]($ox + $p[0]); [int]($oy + $p[1]) }) }
# Draw one group in the tile at (ox, oy) with $pen, then count its strokes and bare ends on screen.
function Tile($pen, $h, $tag, $group, $rep, $ox, $oy) {
  if ($pen::GetForegroundWindow() -ne $h) { [void]$pen::Raise($h); $res.notes += "$tag ${group}#${rep}: window lost the front, raised again" }
  $lines = @($cfg.groups.$group); $xys = @(foreach ($l in $lines) { Xy $l $ox $oy })
  $ends = [int[]]@(foreach ($xy in $xys) { $xy[0] - $ox; $xy[1] - $oy; $xy[-2] - $ox; $xy[-1] - $oy })
  $sw = [Diagnostics.Stopwatch]::StartNew(); foreach ($xy in $xys) { [void]$pen::Line($xy, 3) }; $ms = $sw.ElapsedMilliseconds
  Start-Sleep -Milliseconds 400
  $b = [OsdBench]::Grab($ox, $oy, $cfg.tile.width, $cfg.tile.height); $found = [OsdBench]::Count($b); $bare = [OsdBench]::Bare($b, $ends, 3); $b.Dispose()
  [ordered]@{ set = $tag; group = $group; rep = $rep; strokes = $lines.Count; found = $found; bare = $bare; ms = $ms; ok = ($found -eq $lines.Count -and $bare -eq 0) }
}
# Every group $reps times on the canvas $c, row by row.
function Cap($c) { [Math]::Floor($c.w / $cfg.tile.width) * [Math]::Floor($c.h / $cfg.tile.height) }
function Tiles($pen, $h, $c, $tag, $reps, $groups, $first = 1) {
  $cols = [Math]::Floor($c.w / $cfg.tile.width); $i = 0
  if ((Cap $c) -lt $groups.Count * $reps) { throw "canvas $($c.w)x$($c.h) holds $(Cap $c) tiles, need $($groups.Count * $reps)" }
  foreach ($g in $groups) { for ($r = $first; $r -lt $first + $reps; $r++) {
    $res.tiles += Tile $pen $h $tag $g $r ($c.x + ($i % $cols) * $cfg.tile.width) ($c.y + [Math]::Floor($i / $cols) * $cfg.tile.height); $i++ } }
}
$groups = @('short', 'long', 'dense')
$res.gpuStart = GpuProcs
try {
  if ($cfg.edgeOnly) { $safe = $cfg.settings[0]; $res.safe = $safe.tag } else { # --edge-only: only the browser check, with the one setting given
  foreach ($s in $cfg.settings) {
    if (Late) { $res.notes += "time budget spent before $($s.tag)"; break }
    Log "setting $($s.tag)"; $g = GpuProcs; if ($g -ge $cfg.gpuStop) { $res.notes += "stopped before $($s.tag): $g processes use the GPU"; break }
    $pen = [type]"OsdPen_$($s.tag)"
    foreach ($gr in $groups) { # Paint's first canvas holds about one row of tiles: a window per group, more when it holds fewer
      $miss = 0; for ($done = 0; $done -lt $s.reps) { $w = Open-Win 'mspaint' { Start-Process mspaint.exe } '.'
        try { try { $c = Prepare $w $pen } catch { if (++$miss -ge 3) { throw }; $res.notes += "$($s.tag) $($gr): $_; new window"; continue }; $n = [Math]::Min($s.reps - $done, (Cap $c)); if ($n -lt 1) { throw "canvas $($c.w)x$($c.h) holds no tile" }
          Tiles $pen $w.h $c $s.tag $n @($gr) ($done + 1); Shot $c "paint-$($s.tag)-$gr-$($done + 1)"; $done += $n } finally { Close-Paint $w } } }
    $bad = @($res.tiles | ? { $_.set -eq $s.tag -and -not $_.ok }).Count; $res.passed[$s.tag] = ($bad -eq 0)
    if ($bad) { $fails++ } else { $fails = 0 }; if ($fails -ge 2) { break }
  }
  # Safe pick: one step above the shortest setting that passed with every longer one (the ladder halves).
  $run = 0; for ($i = 1; $i -lt $cfg.settings.Count -and $res.passed[$cfg.settings[$i].tag]; $i++) { $run = $i }
  $safe = if ($run -ge 2) { $cfg.settings[$run - 1] } elseif ($run -eq 1) { $cfg.settings[1] } else { $null }
  $res.shortest = if ($run) { $cfg.settings[$run].tag }; $res.safe = if ($safe) { $safe.tag }
  Log "safe $($res.safe)"
  foreach ($e in @($cfg.settings[0]) + @($safe | ? { $_ })) {
    $g = GpuProcs; if ($g -ge $cfg.gpuStop) { $res.notes += "figure $($e.tag) skipped: $g processes use the GPU"; continue }
    $pen = [type]"OsdPen_$($cfg.settings[0].tag)"; $w = Open-Win 'mspaint' { Start-Process mspaint.exe } '.'
    try { $c = Prepare $w $pen; $fw = $c.f.Rt - $c.f.L; $fh = $c.f.B - $c.f.T; $s = [Math]::Min($c.w, $c.h) - 20
      $lines = @(foreach ($l in $cfg.figure) { ,@(foreach ($p in $l) { ,@([int]($c.x - $c.f.L + 10 + $p[0] * $s), [int]($c.y - $c.f.T + 10 + $p[1] * $s)) }) })
      $jf = Join-Path $out "job-$($e.tag).json"; $sf = Join-Path $out "pen-$($e.tag).ps1"
      @{ hwnd = [long]$w.h; size = @{ width = $fw; height = $fh }; lines = $lines } | ConvertTo-Json -Depth 6 -Compress | Set-Content -Encoding UTF8 $jf
      [IO.File]::WriteAllText($sf, [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($e.script)), (New-Object Text.UTF8Encoding $true))
      Log "figure $($e.tag)"; $sw = [Diagnostics.Stopwatch]::StartNew(); $o = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $sf $jf; $ms = $sw.ElapsedMilliseconds
      Start-Sleep -Milliseconds 400; Shot $c "figure-$($e.tag)"
      $res.e2e += [ordered]@{ set = $e.tag; ms = $ms; result = (@($o) | ? { $_ } | Select-Object -Last 1) }
    } finally { Close-Paint $w }
  }
  }
  if ($safe) {
    $g = GpuProcs; Log 'edge'
    if (Late) { $res.notes += 'Edge check skipped: time budget spent' } elseif ($g -ge $cfg.gpuStop) { $res.notes += "Edge check skipped: $g processes use the GPU" } else {
      $page = Join-Path $out 'canvas.html'; [IO.File]::WriteAllText($page, $cfg.page, (New-Object Text.UTF8Encoding $false))
      $prof = Join-Path $out 'edge-profile'; $pen = [type]"OsdPen_$($safe.tag)"
      $edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
      try { $w = Open-Win 'msedge' { Start-Process $edge "--user-data-dir=`"$prof`" --no-first-run --no-default-browser-check --app=file:///$($page -replace '\\','/')" } '^osdpen'
        $c = Prepare $w $pen; Tiles $pen $w.h $c "edge-$($safe.tag)" 1 $groups; Start-Sleep -Milliseconds 300; Shot $c "edge-$($safe.tag)"
        $res.edge = [ordered]@{ set = $safe.tag; title = (Get-Title $w.h); strokes = ($groups | % { @($cfg.groups.$_).Count } | measure -Sum).Sum }
      } finally {
        Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like "*osd-pen-bench*" } | % { Stop-Process -Id $_.ProcessId -Force -ea 0 }
      }
    }
  }
} catch { $res.notes += "error: $($_.Exception.Message) at line $($_.InvocationInfo.ScriptLineNumber)" }
$res.gpuEnd = GpuProcs
$res.leftover = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like "*osd-pen-bench*" }).Count
$line = 'OSDPEN ' + ($res | ConvertTo-Json -Depth 6 -Compress); Set-Content (Join-Path $out 'result.txt') $line; Log 'done'; $line
