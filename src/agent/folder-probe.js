// Where the file manager's front window really is, and where the system's known folders are (folder-check.js).
// A window title is not a location: on Windows an Explorer window on any folder named 下载 is titled 下载, and the
// Downloads known folder itself may live on another drive (the ROG test PC keeps it at E:\迅雷下载). So both sides
// are read from the system:
//   macOS: the target of Finder's front window, by AppleScript in the service's osascript pool; known folders are the
//          fixed folders in the home folder.
//   Windows: the topmost visible Explorer window (CabinetWClass) in z-order, and the folder each Shell.Application
//          window on that HWND shows (one per tab); known folders through the shell: namespace, which follows a
//          folder the user moved. One hidden PowerShell, about 0.4 to 0.8 s on the ROG.
// probeFolder(key) -> {front: [paths] | [] (no file manager window), want: path} or null when it cannot be read.
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { osascript } from "./native-tools/sh.js";

// Known folders: the folder in the macOS home folder, and the Windows shell: name.
export const KNOWN = {
  downloads: { mac: "Downloads", win: "Downloads" },
  documents: { mac: "Documents", win: "Personal" },
  desktop: { mac: "Desktop", win: "Desktop" },
  pictures: { mac: "Pictures", win: "My Pictures" },
  music: { mac: "Music", win: "My Music" },
  videos: { mac: "Movies", win: "My Video" },
  home: { mac: "", win: "Profile" },
};
const TIMEOUT_MS = 4000;

const FINDER = `tell application "Finder"
  if (count Finder windows) is 0 then return ""
  return POSIX path of (target of Finder window 1 as alias)
end tell`;

const PS = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class OsdFolder {
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static long Front() {
    for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero; h = GetWindow(h, 2)) {
      if (!IsWindowVisible(h) || IsIconic(h)) continue;
      var sb = new StringBuilder(64); GetClassName(h, sb, 64);
      if (sb.ToString() == "CabinetWClass") return h.ToInt64();
    }
    return 0;
  }
}
'@
$front = [OsdFolder]::Front()
$sh = New-Object -ComObject Shell.Application
$paths = @(if ($front) { foreach ($w in $sh.Windows()) { try { if ([long]$w.HWND -eq $front) { [string]$w.Document.Folder.Self.Path } } catch { '?' } } })
@{ front = $paths; want = [string]$sh.NameSpace('shell:' + $env:OSD_FOLDER).Self.Path } | ConvertTo-Json -Compress`;

const real = (p) => { try { return realpathSync(p); } catch { return p; } };

/** The system's path of a known folder on macOS. */
export const macKnown = (key, home = homedir()) => real(join(home, KNOWN[key].mac));

async function probeMac(key, run) {
  const out = await osascript(FINDER, TIMEOUT_MS, run);
  const p = String(out ?? "").trim();
  return { front: p ? [real(p)] : [], want: macKnown(key) };
}

function probeWin(key, run) {
  return new Promise((ok) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS],
    { timeout: TIMEOUT_MS, windowsHide: true, env: { ...process.env, OSD_FOLDER: KNOWN[key].win } },
    (err, stdout) => {
      if (err) return ok(null);
      try {
        const j = JSON.parse(String(stdout).trim());
        const front = [].concat(j.front ?? []).map(String);
        ok(j.want && !front.includes("?") ? { front, want: String(j.want) } : null);
      } catch { ok(null); }
    }));
}

/** Never throws: null when the location cannot be read. run: execFile (Windows) or the sh.js runner (macOS), for tests. */
export async function probeFolder(key, { os = process.platform, run } = {}) {
  if (!KNOWN[key]) return null;
  try {
    if (os === "darwin") return await probeMac(key, run);
    if (os === "win32") return await probeWin(key, run ?? execFile);
  } catch {}
  return null;
}
