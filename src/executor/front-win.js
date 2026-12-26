// The app in front on Windows, for stage.js: one PowerShell process watches the foreground window and prints its
// process each time it changes, so a check before every step costs nothing (a PowerShell per check would add a
// second or more). It starts on the first check and ends after a minute without one.
import { spawn as nodeSpawn } from "node:child_process";

const IDLE_MS = 60_000;
const PS = `$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class OsdFront {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
$last = ''
while ($true) {
  $h = [OsdFront]::GetForegroundWindow(); $p = 0; [void][OsdFront]::GetWindowThreadProcessId($h, [ref]$p)
  $name = ''; if ($p -ne 0) { $name = (Get-Process -Id $p).ProcessName }
  $line = "$([long]$h)|$p|$name"
  if ($line -ne $last) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $line }
  Start-Sleep -Milliseconds 250
}`;

// -EncodedCommand, not "-Command -": PowerShell runs a script read from stdin line by line, so the here-string and
// the while block never ran and the watcher exited at once (ROG 2026-12-26: front() was null on every check).
export const encoded = (script) => Buffer.from(script, "utf16le").toString("base64");

/** Parses one watcher line ("hwnd|pid|name") into {hwnd, pid, name, exe}, or null. */
export function parseFront(line) {
  const [hwnd, pid, name] = String(line).trim().split("|");
  if (!hwnd || !name) return null;
  return { hwnd: Number(hwnd), pid: Number(pid), name, exe: `${name}.exe` };
}

export class ForegroundWatch {
  constructor({ spawn = nodeSpawn, now = Date.now } = {}) { Object.assign(this, { spawn, now }); this.child = null; this.latest = null; this.timer = null; }

  /** The app in front ({name, exe, pid, hwnd}), or null until the watcher has reported once. */
  async front() {
    if (!this.child) this.start();
    this.used = this.now();
    if (!this.latest) await new Promise((r) => { this.ready = r; setTimeout(r, 3000).unref?.(); });
    return this.latest;
  }

  start() {
    const child = this.spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(PS)], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    this.child = child;
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { const f = parseFront(buf.slice(0, i)); buf = buf.slice(i + 1); if (f) { this.latest = f; this.ready?.(); } }
    });
    child.on("exit", () => { if (this.child === child) { this.child = null; this.latest = null; } });
    this.timer = setInterval(() => { if (this.now() - this.used > IDLE_MS) this.stop(); }, 10_000);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.child?.kill(); this.child = null; this.latest = null; }
}
