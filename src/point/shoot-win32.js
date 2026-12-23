// Windows point shot: the monitor under the pointer with Graphics.CopyFromScreen, then the ring, its
// number and the words drawn with System.Drawing, in one hidden PowerShell process. The script runs
// per-monitor DPI aware, so the pointer and the picture are both in physical pixels (the space
// GetCursorPos and the Windows app's pointer context use). Nothing moves, nothing comes to the front.
// Arguments travel as JSON in an environment variable, which keeps Chinese words intact.
import { execFile } from "node:child_process";
import { psError } from "./paste-win32.js";

const PS = String.raw`$ErrorActionPreference = 'Stop'
$a = $env:OSD_POINT_ARGS | ConvertFrom-Json
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OsdDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
}
'@
try { [void][OsdDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { [void][OsdDpi]::SetProcessDPIAware() }
if ($null -eq $a.x -or $null -eq $a.y) { $p = New-Object OsdDpi+P; [void][OsdDpi]::GetCursorPos([ref]$p); $x = $p.X; $y = $p.Y } else { $x = [int]$a.x; $y = [int]$a.y }
$scr = [System.Windows.Forms.Screen]::FromPoint((New-Object System.Drawing.Point($x, $y))).Bounds
if ($a.reuse) {
  # Drawn again from the raw capture (new words); the pointer and monitor are the ones it was taken on.
  $raw = [System.Drawing.Image]::FromFile($a.shot)
  $bmp = New-Object System.Drawing.Bitmap($raw.Width, $raw.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.DrawImage($raw, 0, 0, $raw.Width, $raw.Height); $g.Dispose(); $raw.Dispose()
  $scr = New-Object System.Drawing.Rectangle([int]$a.dx, [int]$a.dy, $bmp.Width, $bmp.Height)
} else {
  $bmp = New-Object System.Drawing.Bitmap($scr.Width, $scr.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($scr.X, $scr.Y, 0, 0, $bmp.Size)
  $g.Dispose()
  $bmp.Save($a.shot, [System.Drawing.Imaging.ImageFormat]::Png)
  [Console]::Out.WriteLine('GRABBED'); [Console]::Out.Flush()
}
$s = [double]$a.scale; if ($s -le 0) { $s = [Math]::Max([double]1, [double]$scr.Height / 1080) }
$px = $x - $scr.X; $py = $y - $scr.Y; $r = [double]$a.radius * $s
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
$white = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(230, 255, 255, 255), [single](9 * $s))
$red = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 255, 59, 48), [single](5 * $s))
$g.DrawEllipse($white, [single]($px - $r), [single]($py - $r), [single](2 * $r), [single](2 * $r))
$g.DrawEllipse($red, [single]($px - $r), [single]($py - $r), [single](2 * $r), [single](2 * $r))
$b = 15 * $s; $bx = $px + $r * 0.72; $by = $py - $r * 0.72
$g.FillEllipse((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 59, 48))), [single]($bx - $b), [single]($by - $b), [single](2 * $b), [single](2 * $b))
$numFont = New-Object System.Drawing.Font('Segoe UI', [single](13 * $s), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$fmt = New-Object System.Drawing.StringFormat; $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
$g.DrawString([string]$a.n, $numFont, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF([single]($bx - $b), [single]($by - $b), [single](2 * $b), [single](2 * $b))), $fmt)
$cw = [Math]::Min($bmp.Width, [int]($a.close[0] * $s)); $ch = [Math]::Min($bmp.Height, [int]($a.close[1] * $s))
$ox = [Math]::Max(0, [Math]::Min($bmp.Width - $cw, [int]($px - $cw / 2))); $oy = [Math]::Max(0, [Math]::Min($bmp.Height - $ch, [int]($py - $ch / 2)))
$crop = $bmp.Clone((New-Object System.Drawing.Rectangle($ox, $oy, $cw, $ch)), $bmp.PixelFormat)
$crop.Save($a.closeup, [System.Drawing.Imaging.ImageFormat]::Png); $crop.Dispose()
if ($a.caption) {
  $font = New-Object System.Drawing.Font('Microsoft YaHei UI', [single](20 * $s), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $pad = 14 * $s; $maxW = $bmp.Width - 16 * $s - 2 * $pad
  $sz = $g.MeasureString([string]$a.caption, $font, [int]$maxW)
  $bw = $sz.Width + 2 * $pad; $bh = $sz.Height + 2 * $pad
  # A band at the bottom centre, so the words never cover what the ring points at; above the ring when it sits there.
  $top = $bmp.Height - $bh - 40 * $s; if ($py + $r -gt $top) { $top = [Math]::Max(8 * $s, $py - $r - 16 * $s - $bh) }
  $left = ($bmp.Width - $bw) / 2
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath; $d = 20 * $s
  $path.AddArc([single]$left, [single]$top, [single]$d, [single]$d, 180, 90); $path.AddArc([single]($left + $bw - $d), [single]$top, [single]$d, [single]$d, 270, 90)
  $path.AddArc([single]($left + $bw - $d), [single]($top + $bh - $d), [single]$d, [single]$d, 0, 90); $path.AddArc([single]$left, [single]($top + $bh - $d), [single]$d, [single]$d, 90, 90); $path.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(209, 28, 28, 30))), $path)
  $g.DrawString([string]$a.caption, $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF([single]($left + $pad), [single]($top + $pad), [single]$sz.Width, [single]$sz.Height)))
}
$g.Dispose()
$bmp.Save($a.marked, [System.Drawing.Imaging.ImageFormat]::Png)
@{ x = $x; y = $y; px = $px; py = $py; scale = $s; width = $bmp.Width; height = $bmp.Height; display = @{ x = $scr.X; y = $scr.Y; width = $scr.Width; height = $scr.Height } } | ConvertTo-Json -Compress
`;

export const encodedScript = () => Buffer.from(PS, "utf16le").toString("base64");

// One shot; `scale` sizes the ring and text (0: from the monitor height, 1 at 1080 px). Returns where it was.
// onGrab runs once the raw capture is on disk (the script prints GRABBED), before the drawing.
export function shootWin32({ x = null, y = null, n = 1, caption = "", radius = 46, close = [560, 340], scale = 0, onGrab, reuse, dx, dy }, paths, run = execFile) {
  const env = { ...process.env, OSD_POINT_ARGS: JSON.stringify({ x, y, n, caption, radius, close, scale, reuse: !!reuse, dx, dy, ...paths }) };
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedScript()];
  return new Promise((ok, fail) => {
    const child = run("powershell.exe", args, { env, timeout: 20000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out, err) => {
      if (e) return fail(new Error(`point shot: ${psError(err) || e.message}`));
      try { ok(JSON.parse(String(out).trim().split("\n").pop())); } catch { fail(new Error(`point shot: unreadable answer ${String(out).slice(0, 200)}`)); }
    });
    if (onGrab && child?.stdout) {
      let told = false;
      child.stdout.on("data", (d) => { if (!told && String(d).includes("GRABBED")) { told = true; onGrab(); } });
    }
  });
}

// Draws a shot again from its raw capture with new words, at the pointer it was taken at.
export const remarkWin32 = ({ x, y, n, caption, display, scale = 0, radius, close }, paths, run) =>
  shootWin32({ x, y, n, caption, scale, radius, close, reuse: true, dx: display?.x ?? 0, dy: display?.y ?? 0 }, paths, run);
