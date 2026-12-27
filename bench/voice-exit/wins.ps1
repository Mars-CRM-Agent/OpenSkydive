# [Wins]::Of(pid): the visible, uncloaked windows of one process with a size, as "class WxH" (win.ps1).
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Wins {
  delegate bool Enum(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Enum f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  public struct RECT { public int L, T, R, B; }
  public static string[] Of(uint pid) {
    var list = new List<string>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      RECT r; GetWindowRect(h, out r); if (r.R - r.L < 8 || r.B - r.T < 8) return true;
      var c = new StringBuilder(128); GetClassName(h, c, 128);
      list.Add(c + " " + (r.R - r.L) + "x" + (r.B - r.T)); return true;
    }, IntPtr.Zero);
    return list.ToArray();
  }
}
"@

# The runners start their own service: one left on the port by a run that was cut off holds old code, and its results
# would be reported as this commit's (2026-12-26). Ends the script then.
function Assert-PortFree([int] $port) {
  $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $c) { return }
  Write-Host "ABORT: port $port is taken by process $($c.OwningProcess), started $((Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).StartTime.ToString('s')); end it first"
  exit 3
}

# Points the service about to start at stub-planner.js on $port (a planner that never finishes; for a machine with
# no signed-in account, whose free credits are spent). Returns the stub's process.
function Use-StubPlanner([string] $node, [int] $port, [string] $dir) {
  $p = Start-Process -FilePath $node -ArgumentList @("`"$PSScriptRoot\stub-planner.js`"", "$port", "60") -PassThru -WindowStyle Hidden
  $cfg = Join-Path $dir "config.json"
  [IO.File]::WriteAllText($cfg, (@{ providers = @(@{ name = "bench-stub"; baseUrl = "http://127.0.0.1:$port/v1"; model = "stub" }) } | ConvertTo-Json -Depth 4))
  $env:OPENSKYDIVE_CONFIG = $cfg; $env:OPENSKYDIVE_PROVIDER = "bench-stub"
  $p
}

# Processes on the GPU. Near 67 on the ROG every new window program crashed at start in dwmcorei.dll (0x8898008d,
# 2026-12-25), so a batch stops opening windows at $limit.
function Gpu-Apps { try { @(nvidia-smi --query-compute-apps=pid --format=csv,noheader | Where-Object { $_.Trim() }).Count } catch { 0 } }
