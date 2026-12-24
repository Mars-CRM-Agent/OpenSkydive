# Reads back what the apps show after a take (run.js state checks), as JSON: the text of each Notepad window's open
# document, each Calculator's display, the title of every Edge tab, and the running process ids of the names asked.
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

$out = [ordered]@{ notepad = @(); calculator = @(); edge = @(); procs = [ordered]@{} }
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
# Every tab of every Edge window (its name is the page title), so a new tab shows up even behind another.
foreach ($p in Get-Process msedge) {
  if ($p.MainWindowHandle -eq 0) { continue }
  $tabs = $A::FromHandle($p.MainWindowHandle).FindAll($T::Descendants, (New-Object $C ($A::ControlTypeProperty, $CT::TabItem)))
  foreach ($t in $tabs) { $out.edge += $t.Current.Name }
}
foreach ($n in $Procs.Split(",")) { $out.procs[$n] = @(Get-Process $n | ForEach-Object { $_.Id }) }
$out | ConvertTo-Json -Compress -Depth 4
