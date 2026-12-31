// macOS side of the service: where config and state live, how the native helper app is found and
// started, how apps are reopened in the background, and the host tools other modules shell out to.
// Paths are POSIX on purpose, so Windows test runs exercise exactly what a Mac does.
import { execFile, execFileSync, spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { axTrusted } from "../executor/axframe.js";
import { awaitFile, titleFor } from "./awaitfile.js";
import { cachedDir } from "./statedir.js";
import { helperExit } from "./darwin-helper.js";

const { join } = posix;
const home = () => homedir().replaceAll("\\", "/");

export const HELPER = "OpenSkydiveNative.app";

// ~/.local/state/openskydive, or Application Support when that cannot be written (statedir.js).
const stateDir = cachedDir(() => [join(home(), ".local/state/openskydive"), join(home(), "Library/Application Support/OpenSkydive/state")]);

// Helper candidates, first existing wins:
//   1. executor.nativeApp in the config / OPENSKYDIVE_NATIVE_APP
//   2. the OpenSkydive.app this service is bundled in: Contents/Helpers/OpenSkydiveNative.app
//   3. /Applications/OpenSkydive.app/Contents/Helpers/OpenSkydiveNative.app
//   4. /Applications/OpenSkydiveNative.app (native/build.sh --install)
//   5. the repository build: native/build/OpenSkydiveNative.app
function helperCandidates(explicit, serviceRoot) {
  if (explicit) return [explicit];
  const list = [];
  const m = /^(.*\.app)\/Contents\/Resources\/service$/.exec(serviceRoot);
  if (m) list.push(join(m[1], "Contents/Helpers", HELPER));
  list.push(join("/Applications/OpenSkydive.app/Contents/Helpers", HELPER));
  list.push(join("/Applications", HELPER));
  list.push(join(serviceRoot, "native/build", HELPER));
  return list;
}

// Executable inside an OpenSkydiveNative.app bundle, or the path itself when it already points to a binary.
export function helperExecutable(path) {
  const p = String(path).replace(/\/+$/, "");
  return p.endsWith(".app") ? join(p, "Contents/MacOS/OSDNative") : p;
}

// Spawn the helper's executable directly instead of through LaunchServices (`open`): as a child
// of the app-hosted service it inherits OpenSkydive.app as its TCC responsible process, so one
// Accessibility and one Screen Recording grant cover both the app and the helper. Detached and
// unref'd so it survives a service restart (`openskydive restart`); quit and update stop it via
// ServiceSupervisor.stopNestedHelper / UpdateInstaller. A non-default socket gets its own lock beside
// it, so a test helper never loses the one-instance lock to the user's helper (#224). Resolves with
// {pid, exited}: exited settles when the helper process ends, so the client need not wait out a
// helper that is already gone.
function launchHelper(path, { socket } = {}, spawnFn = nodeSpawn) {
  const exe = helperExecutable(path);
  return new Promise((ok, fail) => {
    const defaultSock = join(home(), ".local/state/openskydive/native.sock");
    const custom = socket && socket !== defaultSock;
    const lock = custom ? join(posix.dirname(socket), "native.lock") : join(stateDir(), "native.lock");
    const extra = custom ? { OPENSKYDIVE_NATIVE_SOCK: socket, OPENSKYDIVE_NATIVE_LOCK: lock } : {};
    let child;
    try {
      child = spawnFn(exe, [], { detached: true, stdio: "ignore", env: { ...process.env, ...extra } });
    } catch (e) { fail(new Error(`could not launch ${path}: ${e.message}`)); return; }
    child.once("error", (e) => fail(new Error(`could not launch ${path}: ${e.message}`)));
    child.once("spawn", () => { child.unref(); ok({ pid: child.pid, exited: helperExit(child, lock) }); });
  });
}

// `open -g` shows a hidden app and reopens its main window without activating it (the front app,
// focus and pointer stay where they are).
export function openArgs(app) {
  const a = String(app);
  if (a.startsWith("/") || a.endsWith(".app")) return ["-g", a];
  if (/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){2,}$/.test(a)) return ["-g", "-b", a];
  return ["-g", "-a", a];
}

function reopenApp(app, run = execFile) {
  return new Promise((resolve, reject) => {
    run("/usr/bin/open", openArgs(app), { timeout: 10000 }, (err, _out, stderr) =>
      err ? reject(new Error(`could not reopen ${app}: ${(stderr || err.message).toString().trim()}`)) : resolve());
  });
}

// Expand ~ or file:// URLs against the user's home directory so callers can pass "~/Desktop/foo"
// without guessing the macOS username.
export function expandPath(file, homeDir = home()) {
  let f = String(file).trim();
  if (/^file:\/\//i.test(f)) {
    try { f = decodeURIComponent(f.replace(/^file:\/\//i, "")); } catch { f = f.replace(/^file:\/\//i, ""); }
  }
  if (f === "~") return homeDir;
  if (f.startsWith("~/")) return join(homeDir, f.slice(2));
  return f;
}

// Launch in the background: `open -g` never activates the app. With front, plain `open` launches
// or activates it (and reopens a window if it has none); it needs no Apple Events permission.
// With `file`, hands the local path to the app (`open -g -a <app> <path>`), opening it without
// stealing focus or driving an Open panel. Resolves with the name or id that opened it. A bundle id
// no installed app has (e.g. com.apple.iWork.Numbers) is tried once more by its last part as name.
// A file that is not there yet is waited for briefly (awaitfile.js); `exists` and `title` are for tests.
// With `url` (http or https, checked by agent/weblink.js), the browser opens that address in the background.
// The title of a window of app showing a file of that name (wintitles.js; loaded late: it imports the platform).
async function openTitle(app, name) {
  const { appWindows } = await import("../wintitles.js");
  return titleFor((await appWindows(app)).map((w) => w.title), name);
}

async function openApp(app, { front = false, file = null, url = null, exists, title, signal } = {}, run = execFile) {
  const tail = url ? [url] : file ? [expandPath(file)] : [];
  if (file) await awaitFile(tail[0], { ...(exists && { exists }), openTitle: title ?? ((name) => openTitle(app, name)) }).catch((e) => { throw new Error(`open ${app}: ${e.message}`); });
  const once = (target) => new Promise((ok, fail) => run("open", [...(front ? target : ["-g", ...target]), ...tail], { timeout: 15000, signal },
    (e, _out, stderr) => (e ? fail(new Error((stderr || e.message).toString().trim())) : ok())));
  const failed = (e) => { throw new Error(`open ${app}: ${e.message}`); };
  if (!/^[\w-]+(\.[\w-]+)+$/.test(app) || app.endsWith(".app")) return once(["-a", app]).then(() => app, failed);
  const name = app.split(".").pop();
  return once(["-b", app]).then(() => app, (e) => {
    signal?.throwIfAborted();
    return once(["-a", name]).then(() => name, () => failed(e));
  });
}

// OpenSkydive's own Settings window: the app handles openskydive://settings (app/, AppDelegate).
// `open -b` sends the URL to that bundle even when another copy registered the scheme first.
export const APP_BUNDLE = "fun.brezza.openskydive.app";
// pane: a Settings pane to open (agents, model, account, ...), as openskydive://settings?pane=<name>.
function openSettings(pane = "", run = execFile) {
  if (typeof pane === "function") [run, pane] = [pane, ""]; // openSettings(run), as tests call it
  return new Promise((ok, fail) => run("/usr/bin/open", ["-b", APP_BUNDLE, `openskydive://settings${pane ? `?pane=${encodeURIComponent(pane)}` : ""}`], { timeout: 15000 },
    (e) => (e ? fail(new Error(`could not open OpenSkydive Settings: ${e.message}`)) : ok())));
}

// Another openskydive:// link for the app, such as openskydive://scale?change=smaller (resize_bar, bar.js). It goes
// with -g: the user's app stays in front, only the command bar changes.
// When the service runs inside an OpenSkydive.app bundle (or OPENSKYDIVE_APP_PATH is set), target that
// exact bundle with `-a` so LaunchServices does not route the URL to a different installed copy.
function openAppLink(link, run = execFile) {
  const appPath = process.env.OPENSKYDIVE_APP_PATH || /^(.*\.app)\/Contents\/Resources\/service\//.exec(process.argv[1] || "")?.[1];
  const target = appPath ? ["-a", appPath] : ["-b", APP_BUNDLE];
  return new Promise((ok, fail) => run("/usr/bin/open", ["-g", ...target, link], { timeout: 15000 },
    (e) => (e ? fail(new Error(`could not reach the OpenSkydive app: ${e.message}`)) : ok())));
}

// Pid listening on a TCP port, or null.
function listener(port) {
  try {
    return Number(execFileSync("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]).toString().trim().split("\n")[0]) || null;
  } catch { return null; }
}

// The process start time guards the live queue against pid reuse.
function processStart(pid) {
  try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } }).toString().trim() || null; } catch { return null; }
}

// A bundle id as given, or the id inside an .app path.
function appId(arg) {
  const a = arg.replace(/\/+$/, "");
  if (a.endsWith(".app") || a.includes("/")) {
    return execFileSync("/usr/bin/defaults", ["read", `${a}/Contents/Info`, "CFBundleIdentifier"]).toString().trim();
  }
  if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/.test(a)) throw new Error(`"${arg}" is neither a bundle id nor an .app path`);
  return a;
}

export const darwin = {
  name: "darwin",
  configFile: (env = process.env) => env.OPENSKYDIVE_CONFIG || join(home(), ".config/openskydive/config.json"),
  stateDir,
  tokensPath: () => join(stateDir(), "tokens.json"),
  defaultSocket: () => join(stateDir(), "native.sock"),
  // Approvals file of the Computer Use runtime the chatgpt backend drives.
  approvalsPath: () => join(home(),
    "Library/Group Containers/2DC432GLL2.com.openai.sky.CUAService/Library/Application Support/Software/ComputerUseAppApprovals.json"),
  heldSeparator: ":",
  helperName: HELPER,
  helperCandidates,
  launchHelper,
  // A Unix socket is a file; whether it exists says whether a helper may be listening.
  socketPresent: (path) => existsSync(path),
  reopenApp,
  openApp,
  openSettings,
  openAppLink,
  listener,
  processStart,
  appId,
  appIdUsage: "<bundle id | App.app>",
  axTrusted,
  chatgpt: true,
  draw: true,
  restartHost: "OpenSkydive.app",
  // The app starts the service again when its node process exits cleanly.
  stopService: (pid) => process.kill(pid, "SIGTERM"),
  // openskydive queue --app: launched hidden, never activated.
  startInBackground: (id) => { execFileSync("/usr/bin/open", ["-g", "-b", id]); },
  probeApp: "com.apple.finder",
};
