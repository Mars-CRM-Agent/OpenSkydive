// Browser control, one switch per browser (issue #65). Founder 2026-12-22: browsers are controlled by default; the
// user may turn any browser off in Settings › Browsers. The app writes the browsers turned off to the config file
// (config.json "browserControlOff": ["safari", …]) and only a person in the app changes it: no MCP tool, planner
// action or service route writes it. The list is read again whenever the file changes, so a switch applies to the
// very next input. Password managers, terminals and the other high-risk apps (highrisk.js) are never controlled.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { platform } from "../platform/index.js";

// id, display name (highrisk.js TABLE), macOS bundle id and .app names, Windows image name and install paths
// (relative to Program Files, Program Files (x86) or LocalAppData).
export const BROWSERS = [
  { id: "safari", name: "Safari", mac: "com.apple.Safari", apps: ["Safari"] },
  { id: "chrome", name: "Google Chrome", mac: "com.google.Chrome", apps: ["Google Chrome"], exe: "chrome.exe", win: ["Google\\Chrome\\Application\\chrome.exe"] },
  { id: "edge", name: "Microsoft Edge", mac: "com.microsoft.edgemac", apps: ["Microsoft Edge"], exe: "msedge.exe", win: ["Microsoft\\Edge\\Application\\msedge.exe"] },
  { id: "firefox", name: "Firefox", mac: "org.mozilla.firefox", apps: ["Firefox"], exe: "firefox.exe", win: ["Mozilla Firefox\\firefox.exe"] },
  { id: "arc", name: "Arc", mac: "company.thebrowser.Browser", apps: ["Arc"], exe: "arc.exe" },
  { id: "brave", name: "Brave", mac: "com.brave.Browser", apps: ["Brave Browser"], exe: "brave.exe", win: ["BraveSoftware\\Brave-Browser\\Application\\brave.exe"] },
  { id: "opera", name: "Opera", mac: "com.operasoftware.Opera", apps: ["Opera"], exe: "opera.exe", win: ["Programs\\Opera\\opera.exe"] },
  { id: "vivaldi", name: "Vivaldi", mac: "com.vivaldi.Vivaldi", apps: ["Vivaldi"], exe: "vivaldi.exe", win: ["Vivaldi\\Application\\vivaldi.exe"] },
  { id: "chromium", name: "Chromium", mac: "org.chromium.Chromium", apps: ["Chromium"], exe: "chromium.exe", win: ["Chromium\\Application\\chrome.exe"] },
  { id: "zen", name: "Zen", mac: "app.zen-browser.zen", apps: ["Zen", "Zen Browser"], exe: "zen.exe", win: ["Zen Browser\\zen.exe"] },
];
const BY_NAME = new Map(BROWSERS.map((b) => [b.name.toLowerCase(), b]));
export const KEY = "browserControlOff";

// The browser row of a high-risk hit (highrisk.js), or null.
export const browserOf = (hit) => (hit?.kind === "browser" ? BY_NAME.get(String(hit.name).toLowerCase()) ?? null : null);

let cache = { file: null, mtimeMs: -1, size: -1, ids: new Set() };

const ALL = () => new Set(BROWSERS.map((b) => b.id));

// The ids that are on: every browser but those the user turned off, from the config file; re-read whenever the
// file's mtime or size changes. A file that exists but cannot be read turns every browser off (fail closed).
export function enabledBrowsers(file = platform.configFile()) {
  let st;
  try { st = statSync(file); } catch { cache = { file, mtimeMs: -1, size: -1, ids: ALL() }; return cache.ids; }
  if (cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.ids;
  let ids = new Set();
  try {
    const off = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""))?.[KEY];
    ids = ALL();
    if (Array.isArray(off)) for (const x of off) ids.delete(x);
  } catch { /* unreadable: every browser off */ }
  cache = { file, mtimeMs: st.mtimeMs, size: st.size, ids };
  return ids;
}

// True when `hit` is a browser that is on. Anything else (a password manager, a terminal, a browser left off) is false.
export function browserAllowed(hit, enabled = enabledBrowsers) {
  const b = browserOf(hit);
  return !!b && enabled().has(b.id);
}

function installedMac(b) {
  const roots = ["/Applications", "/System/Applications", "/System/Cryptexes/App/System/Applications", join(homedir(), "Applications")];
  return b.apps.some((a) => roots.some((r) => existsSync(join(r, `${a}.app`))));
}

function installedWin(b, env = process.env) {
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
  return (b.win ?? []).some((p) => roots.some((r) => existsSync(join(r, p))));
}

// The browsers on this machine with their switch, for Settings › Browsers on both apps (GET /browsers):
// [{id, name, on}]. Safari is macOS only; a browser without a Windows build is left out on Windows.
export function browserList({ os = platform.name, enabled = enabledBrowsers, installed = os === "darwin" ? installedMac : installedWin } = {}) {
  const on = enabled();
  return BROWSERS.filter((b) => (os === "darwin" ? b.mac : b.exe) && installed(b)).map((b) => ({ id: b.id, name: b.name, on: on.has(b.id) }));
}

// The one-time notice (founder 2026-12-22): the first time OpenSkydive sends input to a browser, the run's answer
// ends with one sentence saying that browser control can be turned off in Settings › Browsers. Browsers already
// noticed are kept in the state dir, so each browser is mentioned once per machine.
const NOTICE_FILE = () => join(platform.stateDir(), "browser-notice.json");
const pending = new Map(); // id -> name, noticed since the last answer

function seen(file) {
  try { const ids = JSON.parse(readFileSync(file, "utf8"))?.seen; return new Set(Array.isArray(ids) ? ids : []); } catch { return new Set(); }
}

// Called on input a browser that is on accepted (guard.js).
export function noteBrowserUse(b, file = NOTICE_FILE()) {
  if (!b || pending.has(b.id)) return;
  const ids = seen(file);
  if (ids.has(b.id)) return;
  pending.set(b.id, b.name);
  ids.add(b.id);
  try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify({ seen: [...ids] })}\n`); } catch { /* shown again next time */ }
}

// `text` with the notice for browsers first used since the last answer, in the user's language (Han: Chinese).
export function withBrowserNotice(text, said = []) {
  if (!pending.size) return text;
  const names = [...pending.values()];
  pending.clear();
  const zh = /\p{Script=Han}/u.test(said.join("")) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(said.join(""));
  const note = zh ? `（OpenSkydive 刚刚在 ${names.join("、")} 里进行了操作。浏览器控制默认开启，可随时在“设置 › 浏览器”中逐个关闭。）`
    : `(OpenSkydive just worked in ${names.join(", ")}. Browser control is on by default; you can turn it off for each browser in Settings › Browsers.)`;
  return text ? `${text}\n\n${note}` : note;
}
