# Reads back what the apps show after a take (run.js state checks), as JSON: the text of each Notepad window's open
# document, each Calculator's display, every Edge tab (runtime id and title), and the running process ids of the names asked.
#   powershell -File readback.ps1 -Procs mspaint,notepad
param([string]$Procs = "mspaint")
$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $T = [System.Windows.Automation.TreeScope]
$C = [System.Windows.Automation.PropertyCondition]; $CT = [System.Windows.Automation.ControlType]

function DocText($win) {
  $docs = $win.FindAll($T::Descendants, (New-Object $C ($A::ControlTypeProperty, $CT::Document)))
  foreach ($d in $docs) {
    $tp = $null
    if ($d.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) { return $tp.DocumentRange.GetText(-1) }
    $vp = $null
    if ($d.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) { return $vp.Current.Value }
  }
  $null
}

$out = [ordered]@{ notepad = @(); calculator = @(); edge = @(); edge_windows = 0; procs = [ordered]@{} }
foreach ($p in Get-Process notepad) {
  if ($p.MainWindowHandle -eq 0) { continue }
  $t = DocText ($A::FromHandle($p.MainWindowHandle))
  if ($null -ne $t) { $out.notepad += $t }
}
# Calculator is hosted by ApplicationFrameHost: find its top-level window by name, then the result element.
$tops = $A::RootElement.FindAll($T::Children, [System.Windows.Automation.Condition]::TrueCondition)
foreach ($w in $tops) {
  if ($w.Current.Name -notmatch '^(计算器|Calculator)$') { continue }
  $r = $w.FindFirst($T::Descendants, (New-Object $C ($A::AutomationIdProperty, "CalculatorResults")))
  if ($r) { $out.calculator += $r.Current.Name }
}
# Every tab of every Edge window: its UIAutomation runtime id (stable while the tab lives, so run.js can tell a tab a
# take opened from one that was there before) and its name (the page title). The walk skips page content (Document
# subtrees), whose own role="tab" elements are not browser tabs. edge_windows counts the named Edge windows, so a
# read that found windows but no tabs shows as unreadable instead of as "no tabs".
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Tabs($el, $depth, $acc) {
  if ($depth -gt 14) { return }
  $c = $walker.GetFirstChild($el)
  while ($c) {
    $ct = $c.Current.ControlType
    if ($ct -eq $CT::TabItem) { $acc.Add([ordered]@{ id = ($c.GetRuntimeId() -join "."); name = $c.Current.Name }) | Out-Null }
    elseif ($ct -ne $CT::Document) { Tabs $c ($depth + 1) $acc }
    $c = $walker.GetNextSibling($c)
  }
}
$edgeIds = @(Get-Process msedge | ForEach-Object { $_.Id })
$out.edge_windows = 0
foreach ($w in $tops) {
  if ($w.Current.ClassName -ne "Chrome_WidgetWin_1" -or $edgeIds -notcontains $w.Current.ProcessId -or -not $w.Current.Name) { continue }
  $out.edge_windows++
  $acc = New-Object System.Collections.ArrayList
  Tabs $w 0 $acc
  foreach ($x in $acc) { $out.edge += $x }
}
foreach ($n in $Procs.Split(",")) { $out.procs[$n] = @(Get-Process $n | ForEach-Object { $_.Id }) }
$out | ConvertTo-Json -Compress -Depth 4
