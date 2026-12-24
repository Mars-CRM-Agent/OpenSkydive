# Closes the Edge tabs whose UIAutomation runtime ids are given (tabs a take opened: run.js passes only ids that were
# not in the read-back before the take), through each tab's own close button (Invoke, no focus or keys). Prints the
# ids it closed, one per line; a tab it cannot find or whose close button it cannot see is left open.
#   powershell -File closetabs.ps1 -Ids 42.1234.4.17,42.1234.4.18
param([string]$Ids)
$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $Scope = [System.Windows.Automation.TreeScope]
$C = [System.Windows.Automation.PropertyCondition]; $CT = [System.Windows.Automation.ControlType]
$want = $Ids.Split(",") | Where-Object { $_ }
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Find($el, $depth, $acc) {
  if ($depth -gt 14) { return }
  $c = $walker.GetFirstChild($el)
  while ($c) {
    $ct = $c.Current.ControlType
    if ($ct -eq $CT::TabItem) { if ($want -contains ($c.GetRuntimeId() -join ".")) { $acc.Add($c) | Out-Null } }
    elseif ($ct -ne $CT::Document) { Find $c ($depth + 1) $acc }
    $c = $walker.GetNextSibling($c)
  }
}
$edgeIds = @(Get-Process msedge | ForEach-Object { $_.Id })
$acc = New-Object System.Collections.ArrayList
foreach ($w in $A::RootElement.FindAll($Scope::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($w.Current.ClassName -eq "Chrome_WidgetWin_1" -and $edgeIds -contains $w.Current.ProcessId) { Find $w 0 $acc }
}
foreach ($tab in $acc) {
  $id = $tab.GetRuntimeId() -join "."
  $btn = $tab.FindFirst($Scope::Descendants, (New-Object $C ($A::ControlTypeProperty, $CT::Button)))
  if ($btn -and $btn.Current.Name -match '关闭|Close') { $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $id }
}
