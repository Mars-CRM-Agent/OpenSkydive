// Where the file manager's front window really is, and where the system's known folders are (folder-check.js).
// A window title is not a location: on Windows an Explorer window on any folder named 下载 is titled 下载, and the
// Downloads known folder itself may live on another drive (the ROG test PC keeps it at E:\迅雷下载). So both sides
// are read from the system:
//   macOS: the target of Finder's front window, by JXA in the service's osascript pool; known folders are the
//          fixed folders in the home folder. Nothing else on macOS sends Finder Apple Events (folders open through
//          /usr/bin/open, Finder is read through AX), so the script first asks, without a prompt, whether this process
//          may automate Finder (AEDeterminePermissionToAutomateTarget, askUserIfNeeded false); when it may not yet
//          (-1744) or not at all (-1743), no event is sent and the location is unknown: the probe never adds an
//          Automation prompt.
//   Windows: the topmost visible Explorer window (CabinetWClass) in z-order, and the folder each Shell.Application
//          window on that HWND shows (one per tab); known folders through the shell: namespace, which follows a
//          folder the user moved. One hidden PowerShell, about 0.4 to 0.8 s on the ROG.
// probeFolder(key) -> {front: [paths] | [] (no file manager window), want: path} or null when it cannot be read, which
// includes an Explorer window whose folder Shell.Application does not list yet (a window that just opened).
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { jxa } from "./native-tools/sh.js";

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

const FINDER = `ObjC.import('CoreServices');
ObjC.bindFunction('AEDeterminePermissionToAutomateTarget', ['int', ['void *', 'unsigned int', 'unsigned int', 'bool']]);
function run() {
  const perm = $.AEDeterminePermissionToAutomateTarget($.NSAppleEventDescriptor.descriptorWithBundleIdentifier('com.apple.finder').aeDesc, 0x2A2A2A2A, 0x2A2A2A2A, false);
  if (perm !== 0) return JSON.stringify({ perm });
  const w = Application('com.apple.finder').finderWindows;
  if (!w.length) return JSON.stringify({ perm, path: '' });
  return JSON.stringify({ perm, path: ObjC.unwrap($.NSURL.URLWithString(w[0].target().url()).path) });
}`;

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
@{ window = [bool]$front; front = $paths; want = [string]$sh.NameSpace('shell:' + $env:OSD_FOLDER).Self.Path } | ConvertTo-Json -Compress`;

const real = (p) => { try { return realpathSync(p); } catch { return p; } };

/** The system's path of a known folder on macOS. */
export const macKnown = (key, home = homedir()) => real(join(home, KNOWN[key].mac));

async function probeMac(key, run) {
  const j = JSON.parse(String(await jxa(FINDER, TIMEOUT_MS, run)).trim());
  if (j.perm !== 0 || typeof j.path !== "string") return null; // not allowed to ask Finder: unknown, never a prompt
  return { front: j.path ? [real(j.path)] : [], want: macKnown(key) };
}

function probeWin(key, run) {
  return new Promise((ok) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS],
    { timeout: TIMEOUT_MS, windowsHide: true, env: { ...process.env, OSD_FOLDER: KNOWN[key].win } },
    (err, stdout) => {
      if (err) return ok(null);
      try {
        const j = JSON.parse(String(stdout).trim());
        const front = [].concat(j.front ?? []).map(String);
        // A window whose folder could not be read is unknown, not "no window".
        ok(j.want && !front.includes("?") && !(j.window && !front.length) ? { front, want: String(j.want) } : null);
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
