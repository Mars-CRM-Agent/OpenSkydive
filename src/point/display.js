// The frame of the display that holds a point, in mark coordinates: macOS global points with a top-left origin
// on the main display (as the app's pointer context), Windows physical pixels (per-monitor DPI aware, as
// GetCursorPos). Used to centre a screen drawing (screen-draw.js fitFigure). null when it cannot be read.
import { execFile } from "node:child_process";
import { jxa } from "../osa/pool.js";
import { platform } from "../platform/index.js";

const MAC = `ObjC.import('AppKit');
function run(argv) {
  const a = JSON.parse(argv[0]);
  const screens = ObjC.unwrap($.NSScreen.screens);
  const mainH = screens[0].frame.size.height;
  let pick = screens[0];
  for (const s of screens) {
    const f = s.frame, top = mainH - (f.origin.y + f.size.height);
    if (a.x >= f.origin.x && a.x < f.origin.x + f.size.width && a.y >= top && a.y < top + f.size.height) { pick = s; break; }
  }
  const f = pick.frame;
  return JSON.stringify({ x: f.origin.x, y: mainH - (f.origin.y + f.size.height), width: f.size.width, height: f.size.height });
}`;

// Work area (without the taskbar) of the monitor under the point; MonitorFromPoint needs no Windows.Forms.
const WIN = String.raw`$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OsdMon {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L; public int T; public int Ri; public int B; }
  [StructLayout(LayoutKind.Sequential)] public struct I { public int Size; public R Mon; public R Work; public int Flags; }
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(P p, int flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref I i);
}
'@
try { [void][OsdMon]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}
$p = New-Object OsdMon+P; $p.X = [int]$env:OSD_X; $p.Y = [int]$env:OSD_Y
$i = New-Object OsdMon+I; $i.Size = [Runtime.InteropServices.Marshal]::SizeOf($i)
[void][OsdMon]::GetMonitorInfo([OsdMon]::MonitorFromPoint($p, 2), [ref]$i)
$w = $i.Work; '{"x":' + $w.L + ',"y":' + $w.T + ',"width":' + ($w.Ri - $w.L) + ',"height":' + ($w.B - $w.T) + '}'`;

const valid = (d) => (d && [d.x, d.y, d.width, d.height].every(Number.isFinite) && d.width > 0 && d.height > 0 ? d : null);

export async function displayAt({ x = 0, y = 0 } = {}, os = platform.name) {
  try {
    if (os === "darwin") return valid(JSON.parse(await jxa(MAC, [JSON.stringify({ x, y })], { timeout: 3000 })));
    if (os === "win32") {
      const out = await new Promise((ok, fail) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN],
        { env: { ...process.env, OSD_X: String(Math.round(x)), OSD_Y: String(Math.round(y)) }, timeout: 8000, windowsHide: true }, (e, o) => (e ? fail(e) : ok(String(o).trim()))));
      return valid(JSON.parse(out.split(/\r?\n/).at(-1)));
    }
  } catch { /* unknown: the figure stays where the planner put it */ }
  return null;
}
