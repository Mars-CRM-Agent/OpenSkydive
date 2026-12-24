# Closes the last -Count Edge tabs whose title matches -Match, through each tab's own close button (UIAutomation
# Invoke, no focus or keys), and prints how many it closed. run.js calls it for the tabs a take opened.
#   powershell -File closetabs.ps1 -Match shopee -Count 1
param([string]$Match, [int]$Count = 1)
$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $Scope = [System.Windows.Automation.TreeScope]
$C = [System.Windows.Automation.PropertyCondition]; $CT = [System.Windows.Automation.ControlType]
$tabs = @()
foreach ($p in Get-Process msedge) {
  if ($p.MainWindowHandle -eq 0) { continue }
  $found = $A::FromHandle($p.MainWindowHandle).FindAll($Scope::Descendants, (New-Object $C ($A::ControlTypeProperty, $CT::TabItem)))
  foreach ($tab in $found) { if ($tab.Current.Name -match $Match) { $tabs += $tab } }
}
$closed = 0
foreach ($tab in ($tabs | Select-Object -Last $Count)) {
  $btn = $tab.FindFirst($Scope::Descendants, (New-Object $C ($A::ControlTypeProperty, $CT::Button)))
  if ($btn -and $btn.Current.Name -match '关闭|Close') { $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $closed++ }
}
$closed
