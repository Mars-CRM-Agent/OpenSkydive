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

$out = [ordered]@{ notepad = @(); calculator = @(); edge = @(); edge_windows = @(); procs = [ordered]@{} }
# PowerShell names are case-insensitive: a loop variable named $t would replace $T (TreeScope) for every lookup after it.
foreach ($p in Get-Process notepad) {
  if ($p.MainWindowHandle -eq 0) { continue }
  $doc = DocText ($A::FromHandle($p.MainWindowHandle))
  if ($null -ne $doc) { $out.notepad += $doc }
}
# Calculator is hosted by ApplicationFrameHost: find its top-level window by name, then the result element.
$tops = $A::RootElement.FindAll($T::Children, [System.Windows.Automation.Condition]::TrueCondition)
foreach ($w in $tops) {
  if ($w.Current.Name -notmatch '^(计算器|Calculator)$') { continue }
  $r = $w.FindFirst($T::Descendants, (New-Object $C ($A::AutomationIdProperty, "CalculatorResults")))
  if ($r) { $out.calculator += $r.Current.Name }
}
# Every tab of every Edge window: its UIAutomation runtime id (stable while the tab lives, so run.js can tell a tab a
# take opened from one that was there before) and its name (the page title). edge_windows lists the windows (title,
# cloaked, tabs read), so a window whose tabs could not be read shows as unreadable instead of as "no tabs".
. (Join-Path $PSScriptRoot "edgetabs.ps1")
$out.edge_windows = @()
foreach ($w in EdgeWindows) {
  $out.edge_windows += [ordered]@{ title = $w.title; cloaked = $w.cloaked; tabs = $w.tabs.Count }
  foreach ($tab in $w.tabs) { $out.edge += [ordered]@{ id = ($tab.GetRuntimeId() -join "."); name = $tab.Current.Name } }
}
foreach ($n in $Procs.Split(",")) { $out.procs[$n] = @(Get-Process $n | ForEach-Object { $_.Id }) }
$out | ConvertTo-Json -Compress -Depth 4
