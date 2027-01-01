// Windows side of the service (docs/windows-executor.md): config in %APPDATA%\OpenSkydive, state in
// %LOCALAPPDATA%\OpenSkydive, the helper `openskydive-native.exe` on the named pipe
// \\.\pipe\openskydive-native-<user name>. Built on path.win32 with its host calls injectable, so
// the unit tests on a Mac exercise the same logic as a Windows run.
import { execFile, execFileSync, spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { win32 as path } from "node:path";
import { awaitFile } from "./awaitfile.js";
import { findStartApp } from "./win32-apps.js";

export const HELPER = "openskydive-native.exe";

export function win32Platform({ env = process.env, home = homedir(), user = safeUser(), pid = process.pid, spawn = nodeSpawn, run = execFile, runSync = execFileSync, installed = existsSync } = {}) {
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
  const stateDir = () => path.join(local, "OpenSkydive");
  const starts = new Map(); // pid -> start time; a pid's start never changes while it lives

  // An openskydive:// link for the Windows app (app-win, ShellApp.HandleProtocol): its registered
  // handler is started with the link, so a running app gets it through its single-instance bridge
  // and an app that is not running starts and handles it, as `open -b` does on macOS.
  const openAppLink = (link) => new Promise((ok, fail) => {
    const exe = appHandler(runSync);
    if (!exe) { fail(new Error("the OpenSkydive app for Windows is not installed (no openskydive:// handler): start OpenSkydive.exe once")); return; }
    let child;
    try { child = spawn(exe, [link], { detached: true, windowsHide: true, stdio: "ignore" }); } catch (e) { fail(new Error(`could not reach the OpenSkydive app: ${e.message}`)); return; }
    child.once("error", (e) => fail(new Error(`could not reach the OpenSkydive app: ${e.message}`)));
    child.once("spawn", () => { child.unref(); ok(); });
  });

  return {
    name: "win32",
    configFile: (e = env) => e.OPENSKYDIVE_CONFIG || path.join(roaming, "OpenSkydive", "config.json"),
    stateDir,
    tokensPath: () => path.join(stateDir(), "tokens.json"),
    defaultSocket: () => `\\\\.\\pipe\\openskydive-native-${user}`,
    approvalsPath: () => path.join(stateDir(), "approvals.json"),
    heldSeparator: ";",
    helperName: HELPER,

    // executor.nativeApp / OPENSKYDIVE_NATIVE_APP alone when given; else the repository build next
    // to the service, then the installed copy the service sits in ({app}\service beside
    // {app}\openskydive-native.exe, on any drive), then the default per-user install.
    helperCandidates(explicit, serviceRoot) {
      if (explicit) return [explicit];
      return [path.join(serviceRoot, "native-win", "target", "release", HELPER), path.join(serviceRoot, "..", HELPER), path.join(local, "Programs", "OpenSkydive", HELPER)];
    },

    // Detached, hidden and unref'd so it never shows a console or blocks the event loop;
    // OPENSKYDIVE_OWNER_PID tells the helper to exit as soon as this service (or its hosting app)
    // ends, crashes or is force-killed, so it never lingers holding its executable locked.
    // A non-default pipe reaches the helper as OPENSKYDIVE_NATIVE_SOCK.
    launchHelper(exe, { socket } = {}) {
      return new Promise((ok, fail) => {
        const owners = [];
        if (Number.isInteger(pid) && pid > 0) owners.push(String(pid));
        const appPid = String(env.OPENSKYDIVE_APP_PID ?? "").trim();
        if (/^[1-9]\d*$/.test(appPid) && !owners.includes(appPid)) owners.push(appPid);
        const extra = {
          ...(owners.length ? { OPENSKYDIVE_OWNER_PID: owners.join(",") } : {}),
          ...(socket && socket !== `\\\\.\\pipe\\openskydive-native-${user}` ? { OPENSKYDIVE_NATIVE_SOCK: socket } : {}),
        };
        let child;
        try {
          child = spawn(exe, [], { detached: true, windowsHide: true, stdio: "ignore", env: { ...env, ...extra } });
        } catch (e) { fail(new Error(`could not launch ${exe}: ${e.message}`)); return; }
        child.once("error", (e) => fail(new Error(`could not launch ${exe}: ${e.message}`)));
        child.once("spawn", () => { child.unref(); ok(); });
      });
    },

    // Probing a named pipe with fs opens an instance of it: let the client dial instead.
    socketPresent: null,

    // The helper launches an app that is not running and restores a minimized window itself,
    // without activating it, so there is nothing to do before asking it again.
    reopenApp: async () => {},

    // front: shell activation, which brings the app forward. Background: the helper launches the
    // app without activating it on the first observe or act that names it. With `file`, hands the
    // local path to the app via Start-Process -ArgumentList (~ expands to the user's home folder).
    // For a web link, launch a known browser directly when its executable is installed.
    async openApp(app, { front = false, file = null, url = null, exists, signal } = {}) {
      if (!front && !file && !url) return;
      const a = String(app);
      if (url && /^https?:\/\//i.test(url) && /^(?:chrome|msedge)$/i.test(a)) {
        const folder = a.toLowerCase() === "chrome" ? "Google\\Chrome" : "Microsoft\\Edge";
        const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA];
        const exe = roots.filter((r) => r && path.isAbsolute(r)).map((r) => path.join(r, folder, "Application", a + ".exe")).find(installed);
        if (exe) {
          signal?.throwIfAborted();
          // The launched process can own the browser. Stop cancels verification, never the browser.
          return new Promise((ok, fail) => {
            const child = spawn(exe, [url], { detached: true, stdio: "ignore" });
            child.once("error", fail);
            child.once("spawn", () => { child.unref(); ok(); });
          });
        }
      }
      const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
      const resolved = url || (file ? expandWinPath(file, home) : null);
      if (resolved && !url) await awaitFile(resolved, exists && { exists }).catch((e) => { throw new Error(`open ${app}: ${e.message}`); });
      // A Start menu AppID that is no file path: a Store app, a program in a known folder ("{GUID}\\cmd.exe"), a generated one.
      const shell = a.includes("!") || /^\{[0-9a-f-]{36}\}\\/i.test(a) || /^Microsoft\.AutoGenerated\./i.test(a);
      const [cmd, args] = shell && !resolved ? ["explorer.exe", [`shell:AppsFolder\\${a}`]]
        : ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
          `Start-Process -FilePath ${q(a)}${resolved ? ` -ArgumentList ${q(resolved)}` : ""}`]];
      return new Promise((ok, fail) => run(cmd, args, { timeout: 15000, windowsHide: true, signal }, (e) =>
        (e && cmd !== "explorer.exe" ? fail(new Error(`open ${app}: ${e.message}`)) : ok())));
    },

    openSettings: (pane = "") => openAppLink(`openskydive://settings${pane ? `?pane=${encodeURIComponent(pane)}` : ""}`).catch((e) => { throw new Error(`could not open OpenSkydive Settings: ${e.message}`); }),
    openAppLink,

    // Pid listening on a TCP port, from `netstat -ano -p TCP` (a listening row has a 0 port remote).
    listener(port) {
      try { return parseNetstat(runSync("netstat", ["-ano", "-p", "TCP"], { windowsHide: true }).toString(), port); } catch { return null; }
    },

    // Start time in UTC, read once per pid with PowerShell (about a third of a second) and cached
    // unless `fresh: true` asks to bypass the cache (live-queue TTL expiry and pre-lock re-verify).
    processStart(pid, { fresh = false } = {}) {
      if (!fresh && starts.has(pid)) return starts.get(pid);
      let v = null;
      try {
        v = runSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
          `(Get-Process -Id ${Number(pid)} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { windowsHide: true, timeout: 10000 }).toString().trim() || null;
      } catch { v = null; }
      if (v) starts.set(pid, v);
      else starts.delete(pid);
      return v;
    },

    appId: windowsAppId,
    findApp: findStartApp, // a name the helper cannot launch -> its Start menu AUMID or .exe path
    appIdUsage: "<image name | path\\to\\app.exe | AUMID>",
    // Windows has no accessibility grant; whether the helper reaches the desktop is its health reply.
    axTrusted: async () => null,
    chatgpt: false,
    draw: true, // pen-win.js: SendInput in the foreground, the one place that takes it
    // OpenSkydive.exe hosts the service (ServiceSupervisor) and starts it again on openskydive://restart.
    // A signal here would be a hard kill, with no executor reset and no one to start the service again.
    restartHost: "OpenSkydive.exe",
    // openskydive queue --app: nothing to do up front; the helper launches the app without
    // activating it on the first observe or act that names it. false says so.
    startInBackground: () => false,
    stopService: (_pid, port) => openAppLink(`openskydive://restart?port=${port}`),
    probeApp: "explorer.exe",
  };
}

function expandWinPath(file, home) {
  const f = String(file).trim();
  if (f === "~") return home;
  if (f.startsWith("~/") || f.startsWith("~\\")) return path.join(home, f.slice(2));
  return f;
}

// The app's path from its per-user protocol registration (ProtocolRegistrar.cs): `"C:\...\OpenSkydive.exe" "%1"`.
export function appHandler(runSync = execFileSync) {
  try {
    const out = runSync("reg", ["query", "HKCU\\Software\\Classes\\openskydive\\shell\\open\\command", "/ve"], { windowsHide: true, timeout: 10000 }).toString();
    return /REG_SZ\s+"([^"]+\.exe)"/i.exec(out)?.[1] ?? null;
  } catch { return null; }
}

function safeUser() { try { return userInfo().username; } catch { return process.env.USERNAME || "user"; } }

export function parseNetstat(text, port) {
  for (const line of String(text).split(/\r?\n/)) {
    const f = line.trim().split(/\s+/);
    if (f[0] !== "TCP" || f.length < 5) continue;
    if (f[1].endsWith(`:${port}`) && /:0$/.test(f[2])) return Number(f.at(-1)) || null;
  }
  return null;
}

// The approvals key of a Windows app: an AppUserModelID as given, else the lower-case image name
// with `.exe` (`notepad`, `C:\Windows\notepad.exe` and `Notepad.EXE` all give `notepad.exe`).
export function windowsAppId(arg) {
  const a = String(arg).trim();
  if (a.includes("!")) {
    if (!/^[\w.-]+![\w.-]+$/.test(a)) throw new Error(`"${arg}" is not an AppUserModelID`);
    return a;
  }
  const base = a.split(/[\\/]/).filter(Boolean).at(-1) ?? "";
  if (!/^[\w .()-]+$/.test(base)) throw new Error(`"${arg}" is neither an image name, an .exe path nor an AppUserModelID`);
  const lower = base.toLowerCase();
  return lower.endsWith(".exe") ? lower : `${lower}.exe`;
}

export const win32 = win32Platform();
