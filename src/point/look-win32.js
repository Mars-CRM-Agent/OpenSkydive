// Windows look for the screen board (look.js): the foreground window when it is an ordinary one, else the topmost
// ordinary window in z-order (visible, not minimised, not a tool window, not cloaked, not OpenSkydive's own) that
// shows on screen, and the monitor it is on, captured with Graphics.CopyFromScreen and scaled to the width the
// planner sees, in one hidden PowerShell process. "Shows" means WindowFromPoint finds it at one of nine points
// inside it: a test window of another process ("W17 测试窗口", 2026-12-24) sat above the page in z-order while
// nothing of it was on screen, and with OpenSkydive's own bar in the foreground the board fitted its writing to that
// window instead of the page. A window that shows nowhere is never picked. The list goes into the look (and its dump),
// so a round can be replayed with the windows it really had (pickWindow). The script runs per-monitor
// DPI aware, so every coordinate is a physical pixel, the space the Windows app draws in.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder s, ref uint n);
  // The name Get-Process gives, without its second of start-up ("" when the process does not say).
  public static string Name(uint pid) {
    IntPtr h = OpenProcess(0x1000, false, pid); if (h == IntPtr.Zero) return "";
    try { var s = new StringBuilder(1024); uint n = 1024; if (!QueryFullProcessImageName(h, 0, s, ref n)) return "";
      string f = System.IO.Path.GetFileName(s.ToString()); return f.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? f.Substring(0, f.Length - 4) : f; }
    finally { CloseHandle(h); }
  }
}
'@
[void][OsdLook]::SetProcessDpiAwarenessContext([IntPtr](-4))
$skip = @($a.skip)
# Every visible window in z-order with what pickWindow (below, in JS) decides by; the pick here only chooses the
# monitor to capture and follows the same rule.
$fg = [OsdLook]::GetForegroundWindow(); $names = @{}
function Windows-Now {
$list = New-Object System.Collections.ArrayList
$h = [OsdLook]::GetTopWindow([IntPtr]::Zero)
while ($h -ne [IntPtr]::Zero -and $list.Count -lt 500) {
  if ([OsdLook]::IsWindowVisible($h) -and -not [OsdLook]::IsIconic($h)) {
    $ex = [OsdLook]::GetWindowLong($h, -20); $cloak = 0; [void][OsdLook]::DwmGetWindowAttribute($h, 14, [ref]$cloak, 4)
    $r = New-Object OsdLook+RECT; [void][OsdLook]::DwmGetWindowAttribute($h, 9, [ref]$r, 16)
    $cls = New-Object System.Text.StringBuilder 128; [void][OsdLook]::GetClassName($h, $cls, 128)
    $procId = [uint32]0; [void][OsdLook]::GetWindowThreadProcessId($h, [ref]$procId)
    if (-not $names.ContainsKey($procId)) { $n = [OsdLook]::Name($procId); $names[$procId] = if ($n) { $n } else { try { (Get-Process -Id $procId).ProcessName } catch { '' } } }
    $t = New-Object System.Text.StringBuilder 256; [void][OsdLook]::GetWindowText($h, $t, 256)
    [void]$list.Add(@{ id = [int64]$h; pid = $procId; owner = $names[$procId]; title = $t.ToString(); cls = $cls.ToString(); ex = $ex; cloak = $cloak
      x = $r.L; y = $r.T; width = $r.R - $r.L; height = $r.B - $r.T; dpi = [OsdLook]::GetDpiForWindow($h); fg = ($h -eq $fg)
      shows = [OsdLook]::Shows($h, $r.L, $r.T, $r.R, $r.B) })
  }
  $h = [OsdLook]::GetWindow($h, 2)
}
$list
}
$list = @(Windows-Now)
$skip = @($a.skip)
$ok = { param($w) ($w.ex -band 0x80) -eq 0 -and ($w.ex -band 0x08000000) -eq 0 -and $w.cloak -eq 0 -and $w.width -gt 120 -and $w.height -gt 120 -and @('Shell_TrayWnd', 'Progman', 'WorkerW', 'Shell_SecondaryTrayWnd') -notcontains $w.cls -and $skip -notcontains $w.owner -and $w.shows }
$found = @($list | Where-Object { $_.fg -and (& $ok $_) }) + @($list | Where-Object { & $ok $_ }) | Select-Object -First 1
if ($null -ne $a.at) {
  # The monitor of that spot (the middle of the caller's window, or a point shot's: shoot-win32.js), or of the pointer now.
  $pt = if ($null -ne $a.at.x -and $null -ne $a.at.y) { New-Object System.Drawing.Point([int]$a.at.x, [int]$a.at.y) } else { [System.Windows.Forms.Cursor]::Position }
} elseif ($found) { $pt = New-Object System.Drawing.Point([int]($found.x + $found.width / 2), [int]($found.y + $found.height / 2)) } else { $pt = [System.Windows.Forms.Cursor]::Position }
$scr = [System.Windows.Forms.Screen]::FromPoint($pt).Bounds
$bmp = New-Object System.Drawing.Bitmap($scr.Width, $scr.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($scr.X, $scr.Y, 0, 0, $bmp.Size); $g.Dispose()
$after = @(Windows-Now) # again after the capture: secret-windows.js paints out password managers only when both agree
$w = if ([int]$a.width -gt 0) { [Math]::Min([int]$a.width, $scr.Width) } else { $scr.Width }; $hh = [int][Math]::Round($scr.Height * $w / $scr.Width)
$small = New-Object System.Drawing.Bitmap($w, $hh)
$g = [System.Drawing.Graphics]::FromImage($small); $g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($bmp, 0, 0, $w, $hh); $g.Dispose()
# The monitor at its own size as well, for reading its words: small print scaled down to 1600 px was not read (ocr in look.js).
if ($a.full -and $w -lt $scr.Width) { $bmp.Save($a.full, [System.Drawing.Imaging.ImageFormat]::Png) }
$bmp.Dispose()
$small.Save($a.out, [System.Drawing.Imaging.ImageFormat]::Png); $small.Dispose()
$dpi = if ($found -and $found.dpi -gt 0) { $found.dpi / 96 } else { [Math]::Max(1, $scr.Height / 1080) }
@{ display = @{ x = $scr.X; y = $scr.Y; width = $scr.Width; height = $scr.Height }; at = @{ x = $pt.X; y = $pt.Y }; dpi = $dpi; windows = $list; windowsAfter = $after } | ConvertTo-Json -Compress -Depth 4
`;

const encoded = () => Buffer.from(PS, "utf16le").toString("base64");

const SHELL = ["Shell_TrayWnd", "Progman", "WorkerW", "Shell_SecondaryTrayWnd"];
const ordinary = (w, skip) => !(w.ex & 0x80) && !(w.ex & 0x08000000) && !w.cloak && w.width > 120 && w.height > 120 && !SHELL.includes(w.cls) && !skip.includes(w.owner);

/**
 * The window the board is for, from the z-ordered window list: the foreground window when it is an ordinary one that
 * shows on screen, else the first such window in z-order, else none (a window that shows nothing is never the page). Ordinary:
 * not a tool or no-activate window, not cloaked, over 120 px each way, not the shell, not OpenSkydive's own.
 */
// A topmost window counts: the page opened as an app window was one, and without it the board took the window
// behind it (v16 on the ROG, 2026-12-24); overlays are tool or no-activate windows.
export function pickWindow(list, skip = []) {
  const fit = (list ?? []).filter((w) => w?.shows && ordinary(w, skip));
  const w = fit.find((x) => x.fg) ?? fit[0];
  return w ? { id: w.id, pid: w.pid, owner: w.owner, title: w.title, x: w.x, y: w.y, width: w.width, height: w.height, dpi: w.dpi } : null;
}

// A window's rectangle as two readers give it: the shadow border one of them counts in is up to about 12 px a side.
const sameFrame = (w, f) => ["x", "y"].every((k) => Math.abs(w[k] - f[k]) <= 16) && ["width", "height"].every((k) => Math.abs(w[k] - f[k]) <= 32);

/** {display, dpi, window, windows, at, png, full?}: png is the monitor at `width` pixels wide (PNG; 0: its own width), full the
 * monitor at its own size when it is wider and `full` is asked. With `at` ({x, y}, nulls: the pointer now) it is that spot's
 * monitor instead of the front window's; frame: that window and its monitor. */
export function lookWin32({ width = 1600, full = false, skip = ["OpenSkydive", "OpenSkydive.Win", "openskydive-native"], frame = null, at = frame && { x: Math.round(frame.x + frame.width / 2), y: Math.round(frame.y + frame.height / 2) } } = {}, run = execFile) {
  const dir = mkdtempSync(join(tmpdir(), "osd-look-")), out = join(dir, "look.png"), whole = join(dir, "full.png");
  const env = { ...process.env, OSD_LOOK_ARGS: JSON.stringify({ width, skip, out, at, ...(full && { full: whole }) }) };
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded()];
  return new Promise((ok, fail) => {
    run("powershell.exe", args, { env, timeout: 20000, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout, err) => {
      try {
        if (e) return fail(new Error(`look: ${psError(err) || e.message}`));
        const r = JSON.parse(String(stdout).trim().split("\n").pop());
        const windows = Array.isArray(r.windows) ? r.windows : [];
        ok({ display: r.display, dpi: r.dpi || 1, at: r.at, window: pickWindow(frame ? windows.filter((w) => sameFrame(w, frame)) : windows, skip), windows, windowsAfter: r.windowsAfter, png: readFileSync(out), ...(full && existsSync(whole) && { full: readFileSync(whole) }) });
      } catch (x) { fail(new Error(`look: ${x.message}`)); } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  });
}
