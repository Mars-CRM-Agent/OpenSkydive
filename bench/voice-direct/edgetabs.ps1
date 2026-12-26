# Edge windows and their tabs for readback.ps1 and closetabs.ps1 (dot-sourced; needs UIAutomationClient loaded).
# Windows come from EnumWindows (visible, titled Chrome_WidgetWin_1 windows of msedge), not from the UIA root, and each
# is walked in the raw view, skipping page content (Document subtrees, whose role="tab" elements are not browser tabs).
# Only browser windows count: their title ends in "Microsoft Edge". Popups such as the translate bubble ("翻译 英语 页面?")
# are visible Chrome_WidgetWin_1 windows of msedge too, but hold no tabs.
# Chromium builds its accessibility tree when a client first asks, so an empty walk is retried.
if (-not ("OsdWin" -as [type])) {
  Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class OsdWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  public static List<object[]> Top() {
    var r = new List<object[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int pid; GetWindowThreadProcessId(h, out pid);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(1024); GetWindowText(h, t, 1024);
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4);
      r.Add(new object[] { h, pid, c.ToString(), t.ToString(), cloaked != 0 });
      return true;
    }, IntPtr.Zero);
    return r;
  }
}
"@
}
function EdgeWindows {
  $A = [System.Windows.Automation.AutomationElement]; $CT = [System.Windows.Automation.ControlType]
  $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
  function Walk($el, $depth, $acc) {
    if ($depth -gt 20) { return }
    $c = $walker.GetFirstChild($el)
    while ($c) {
      $ct = $c.Current.ControlType
      if ($ct -eq $CT::TabItem) { $acc.Add($c) | Out-Null }
      elseif ($ct -ne $CT::Document) { Walk $c ($depth + 1) $acc }
      $c = $walker.GetNextSibling($c)
    }
  }
  $edgeIds = @(Get-Process msedge -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  foreach ($w in [OsdWin]::Top()) {
    if ($w[2] -ne "Chrome_WidgetWin_1" -or $edgeIds -notcontains $w[1] -or $w[3] -notmatch "Microsoft\W*Edge\s*$") { continue }
    $acc = New-Object System.Collections.ArrayList
    for ($try = 0; $try -lt 4 -and $acc.Count -eq 0; $try++) {
      if ($try) { Start-Sleep -Milliseconds 700 }
      try { Walk ($A::FromHandle($w[0])) 0 $acc } catch { }
    }
    [pscustomobject]@{ title = $w[3]; cloaked = $w[4]; tabs = $acc }
  }
}
