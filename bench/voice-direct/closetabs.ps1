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
. (Join-Path $PSScriptRoot "edgetabs.ps1")
$acc = @(EdgeWindows | ForEach-Object { $_.tabs } | Where-Object { $want -contains ($_.GetRuntimeId() -join ".") })
foreach ($tab in $acc) {
  $id = $tab.GetRuntimeId() -join "."
  $btn = $tab.FindFirst($Scope::Descendants, (New-Object $C ($A::ControlTypeProperty, $CT::Button)))
  if ($btn -and $btn.Current.Name -match '关闭|Close') { $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $id }
}
