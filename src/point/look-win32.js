// Windows look for the screen board (look.js): the foreground window when it is an ordinary one, else the topmost
// ordinary window in z-order (visible, not minimised, not a tool window, not cloaked, not OpenSkydive's own) that
// shows on screen, and the monitor it is on, captured with Graphics.CopyFromScreen and scaled to the width the
// planner sees, in one hidden PowerShell process. "Shows" means WindowFromPoint finds it at one of nine points
// inside it: a test window of another process ("W17 测试窗口", 2026-12-24) sat above the page in z-order while
// nothing of it was on screen, and with OpenSkydive's own bar in the foreground the board fitted its writing to that
// window instead of the page. With no window showing, the first ordinary one is used. The script runs per-monitor
// DPI aware, so every coordinate is a physical pixel, the space the Windows app draws in.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { psError } from "./paste-win32.js";

const PS = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$a = $env:OSD_LOOK_ARGS | ConvertFrom-Json
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class OsdLook {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  public static bool Shows(IntPtr h, int l, int t, int r, int b) {
    for (int i = 1; i <= 3; i++) for (int j = 1; j <= 3; j++) {
      var p = new POINT { X = l + (r - l) * i / 4, Y = t + (b - t) * j / 4 };
      if (GetAncestor(WindowFromPoint(p), 2) == h) return true;
    }
    return false;
  }
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
}
'@
[void][OsdLook]::SetProcessDpiAwarenessContext([IntPtr](-4))
$skip = @($a.skip)
$found = $null; $first_ok = $null; $fg = [OsdLook]::GetForegroundWindow()
$h = $fg; $first = $true; if ($h -eq [IntPtr]::Zero) { $first = $false; $h = [OsdLook]::GetTopWindow([IntPtr]::Zero) }
while ($h -ne [IntPtr]::Zero) {
  if ([OsdLook]::IsWindowVisible($h) -and -not [OsdLook]::IsIconic($h)) {
    $ex = [OsdLook]::GetWindowLong($h, -20); $cloak = 0; [void][OsdLook]::DwmGetWindowAttribute($h, 14, [ref]$cloak, 4)
    $r = New-Object OsdLook+RECT; [void][OsdLook]::DwmGetWindowAttribute($h, 9, [ref]$r, 16)
    $cls = New-Object System.Text.StringBuilder 128; [void][OsdLook]::GetClassName($h, $cls, 128)
    $procId = [uint32]0; [void][OsdLook]::GetWindowThreadProcessId($h, [ref]$procId)
    $ok = ($ex -band 0x80) -eq 0 -and ($ex -band 0x08000000) -eq 0 -and ($ex -band 0x8) -eq 0 -and $cloak -eq 0 -and ($r.R - $r.L) -gt 120 -and ($r.B - $r.T) -gt 120 -and @('Shell_TrayWnd', 'Progman', 'WorkerW', 'Shell_SecondaryTrayWnd') -notcontains $cls.ToString()
    $name = if ($ok) { try { (Get-Process -Id $procId).ProcessName } catch { '' } } else { '' }
    if ($ok -and $skip -notcontains $name) {
      $t = New-Object System.Text.StringBuilder 256; [void][OsdLook]::GetWindowText($h, $t, 256)
      $c = @{ id = [int64]$h; pid = $procId; owner = $name; title = $t.ToString(); x = $r.L; y = $r.T; width = $r.R - $r.L; height = $r.B - $r.T; dpi = [OsdLook]::GetDpiForWindow($h) }
      if (-not $first_ok) { $first_ok = $c }
      if ([OsdLook]::Shows($h, $r.L, $r.T, $r.R, $r.B)) { $found = $c; break }
    }
  }
  if ($first) { $first = $false; $h = [OsdLook]::GetTopWindow([IntPtr]::Zero) } else { $h = [OsdLook]::GetWindow($h, 2) }
}
if (-not $found) { $found = $first_ok }
if ($found) { $pt = New-Object System.Drawing.Point([int]($found.x + $found.width / 2), [int]($found.y + $found.height / 2)) } else { $pt = [System.Windows.Forms.Cursor]::Position }
$scr = [System.Windows.Forms.Screen]::FromPoint($pt).Bounds
$bmp = New-Object System.Drawing.Bitmap($scr.Width, $scr.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($scr.X, $scr.Y, 0, 0, $bmp.Size); $g.Dispose()
$w = [Math]::Min([int]$a.width, $scr.Width); $hh = [int][Math]::Round($scr.Height * $w / $scr.Width)
$small = New-Object System.Drawing.Bitmap($w, $hh)
$g = [System.Drawing.Graphics]::FromImage($small); $g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($bmp, 0, 0, $w, $hh); $g.Dispose(); $bmp.Dispose()
$small.Save($a.out, [System.Drawing.Imaging.ImageFormat]::Png); $small.Dispose()
$dpi = if ($found -and $found.dpi -gt 0) { $found.dpi / 96 } else { [Math]::Max(1, $scr.Height / 1080) }
@{ display = @{ x = $scr.X; y = $scr.Y; width = $scr.Width; height = $scr.Height }; dpi = $dpi; window = $found } | ConvertTo-Json -Compress -Depth 4
`;

const encoded = () => Buffer.from(PS, "utf16le").toString("base64");

/** {display, dpi, window, png}: png is the monitor at `width` pixels wide (PNG). */
export function lookWin32({ width = 1600, skip = ["OpenSkydive", "OpenSkydive.Win", "openskydive-native"] } = {}, run = execFile) {
  const dir = mkdtempSync(join(tmpdir(), "osd-look-")), out = join(dir, "look.png");
  const env = { ...process.env, OSD_LOOK_ARGS: JSON.stringify({ width, skip, out }) };
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded()];
  return new Promise((ok, fail) => {
    run("powershell.exe", args, { env, timeout: 20000, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout, err) => {
      try {
        if (e) return fail(new Error(`look: ${psError(err) || e.message}`));
        const r = JSON.parse(String(stdout).trim().split("\n").pop());
        ok({ display: r.display, dpi: r.dpi || 1, window: r.window ?? null, png: readFileSync(out) });
      } catch (x) { fail(new Error(`look: ${x.message}`)); } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  });
}
