// A browser the user does not name ("close the browser", 关闭浏览器, 打开浏览器) is their default
// browser, or the one browser that is open (#42). Models used to guess one (Edge on Windows, Safari on
// the Mac, from the prompt's example) or a word the helper cannot resolve ("browser": not_found),
// and a guessed browser that was not running answered "nothing to quit", so the browser the user
// looked at stayed open. The default is the https handler: LaunchServices on the Mac (a handler that
// is not a known browser, such as a link router, does not count), UserChoice in the registry on Windows.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { platform } from "../platform/index.js";

const GENERIC = /^(?:(?:the|my|your|a|default|web|system|internet)\s+)*browser$|^(?:默认|默認|系统|系統|网页|網頁|常用)?的?(?:浏览器|瀏覽器)$/i;
export const isGenericBrowser = (app) => typeof app === "string" && GENERIC.test(app.trim());

// Bundle id (lower case) -> the name the helper and the user know it by.
export const MAC_BROWSERS = {
  "com.apple.safari": "Safari", "com.google.chrome": "Google Chrome", "com.microsoft.edgemac": "Microsoft Edge",
  "org.mozilla.firefox": "Firefox", "com.brave.browser": "Brave Browser", "company.thebrowser.browser": "Arc",
  "com.operasoftware.opera": "Opera", "com.vivaldi.vivaldi": "Vivaldi", "org.chromium.chromium": "Chromium",
};
// Image names (lower case) of browsers on Windows.
export const WIN_BROWSERS = ["msedge.exe", "chrome.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe", "360se.exe",
  "360chrome.exe", "360chromex.exe", "qqbrowser.exe", "sogouexplorer.exe", "2345explorer.exe", "liebao.exe"];

/** LaunchServices' LSHandlers (plutil JSON) -> the default browser's name, null when it is not a known browser. */
export function macDefault(json) {
  let list = [];
  try { list = JSON.parse(json); } catch { return null; }
  const all = Array.isArray(list) ? list : [];
  const h = all.find((e) => e?.LSHandlerURLScheme === "https") ?? all.find((e) => e?.LSHandlerURLScheme === "http");
  if (!h) return "Safari"; // never chosen: Safari
  return MAC_BROWSERS[String(h.LSHandlerRoleAll ?? "").toLowerCase()] ?? null;
}

/** `reg query` of UserChoice and of its ProgId's open command -> image name ("chrome.exe"), null when unset. */
export const winProgId = (out) => /ProgId\s+REG_SZ\s+(\S+)/i.exec(String(out))?.[1] ?? null;
export function winImage(out) {
  const cmd = /REG_(?:EXPAND_)?SZ\s+(.+)$/im.exec(String(out))?.[1]?.trim() ?? "";
  const exe = (/^"([^"]+\.exe)"/i.exec(cmd) ?? /^(\S+\.exe)/i.exec(cmd))?.[1];
  return exe ? exe.split(/[\\/]/).at(-1).toLowerCase() : null;
}

/** Running browsers, from `lsappinfo list` (Mac: names) or `tasklist /FO CSV /NH` (Windows: image names). */
export function macRunning(out) {
  const ids = new Set([...String(out).matchAll(/bundleID="([^"]+)"/g)].map((m) => m[1].toLowerCase()));
  return Object.entries(MAC_BROWSERS).filter(([id]) => ids.has(id)).map(([, name]) => name);
}
export function winRunning(out) {
  const images = new Set([...String(out).matchAll(/^"([^"]+)"/gm)].map((m) => m[1].toLowerCase()));
  return WIN_BROWSERS.filter((i) => images.has(i));
}

const exec = (file, args) => new Promise((ok) => execFile(file, args, { timeout: 5000, windowsHide: true }, (e, out) => ok(e ? "" : String(out))));
const USER_CHOICE = "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice";
const LS_PLIST = () => join(homedir(), "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist");

export const systemProbe = (os = platform.name, run = exec) => os === "win32"
  ? {
    kind: "win32", fallback: "msedge.exe",
    async defaultBrowser() {
      const id = winProgId(await run("reg", ["query", USER_CHOICE, "/v", "ProgId"]));
      return id ? winImage(await run("reg", ["query", `HKCR\\${id}\\shell\\open\\command`, "/ve"])) : null;
    },
    running: async () => winRunning(await run("tasklist", ["/FO", "CSV", "/NH"])),
  }
  : {
    kind: "darwin", fallback: "Safari",
    defaultBrowser: async () => macDefault(await run("/usr/bin/plutil", ["-extract", "LSHandlers", "json", "-o", "-", LS_PLIST()])),
    running: async () => macRunning(await run("/usr/bin/lsappinfo", ["list"])),
  };

/** The app a generic browser stands for: {app} or, for a quit with several browsers open and none the default, {error}. */
// Opening needs only the default browser: the running list (tasklist on Windows, 2 to 4 s on a busy PC, measured
// 2026-12-23) is read only for a quit or when no default is set. The default is kept for a minute.
let cachedDefault = null;
const DEFAULT_TTL_MS = 60_000;
async function defaultOf(probe, now = Date.now()) {
  if (probe.kind && cachedDefault && cachedDefault.probe === probe.kind && now - cachedDefault.at < DEFAULT_TTL_MS) return cachedDefault.app;
  const app = await probe.defaultBrowser().catch(() => null);
  if (probe.kind && app) cachedDefault = { probe: probe.kind, app, at: now };
  return app;
}

export async function whichBrowser(tool, probe = systemProbe()) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  if (tool !== "quit_app") {
    const def = await defaultOf(probe);
    if (def) return { app: def };
    const open = await probe.running().catch(() => []);
    return { app: open[0] ?? probe.fallback };
  }
  const [def, open] = await Promise.all([probe.defaultBrowser().catch(() => null), probe.running().catch(() => [])]);
  if (def && open.some((b) => same(b, def))) return { app: def };
  if (open.length === 1) return { app: open[0] };
  if (!open.length) return { app: def ?? probe.fallback }; // answers "was not running: nothing to quit"
  return { error: `several browsers are open (${open.join(", ")}) and none is the default browser: call quit_app with the one the user means, or ask which` };
}

/** toPlan for a tool call whose app may be a generic browser. */
export async function browserPlan(name, args, toPlan, probe) {
  if (!isGenericBrowser(args?.app)) return toPlan(name, args);
  const r = await whichBrowser(name, probe ?? systemProbe());
  return r.error ? { error: r.error } : toPlan(name, { ...args, app: r.app });
}
