// change_settings icon_click: what a click on OpenSkydive's own icon opens, set by talking only (no Settings row).
// On macOS the icon is the Dock tile and the mark shown while a task runs (HUDController, RunBadge); on Windows,
// the tray icon (HudWindow.Flight). The apps store it as iconClick ("voice", "type", or unset: follow
// listen_on_open, as the click did before the choice existed) and apply it from openskydive://set?iconClick=.
// The service reads the app's stored value back for icon_click current.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "../platform/index.js";
const APP_BUNDLE = "fun.brezza.openskydive.app"; // the domain the macOS app's AppSettings writes (platform/darwin.js)

export const ICON_CLICKS = ["voice", "type", "default", "current"];
const where = (win) => (win ? "the tray icon" : "the Dock icon or the mark shown while a task runs");

export const iconClickHelp = (win) => `icon_click (what a click on OpenSkydive's own icon, ${where(win)}, opens: ` +
  "voice starts listening at once, type opens the bar ready for typing, default goes back to what it did before (follow listen_on_open), " +
  "current tells which it is now; for \"点图标就开始听我说\", \"点图标时直接打字\", \"点图标恢复默认\", \"点图标现在是什么\"; " +
  "never for clicking another app's icon or a desktop icon, which is a task), ";

export const iconClickProperty = (win) => ({ type: "string", enum: ICON_CLICKS,
  description: `what a click on OpenSkydive's own icon (${where(win)}) opens: voice (listening), type (ready for typing), default (follow listen_on_open again), or current (change nothing, tell which it is)` });

// The app's stored values: {iconClick: "voice"|"type"|"", listenOnOpen: bool}.
function readMac(run = execFileSync) {
  const read = (key) => { try { return run("/usr/bin/defaults", ["read", APP_BUNDLE, key], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } };
  const listen = read("listenOnOpen");
  return { iconClick: read("iconClick") ?? "", listenOnOpen: listen == null ? true : listen === "1" }; // AppSettings: on unless turned off
}
function readWin(file = join(process.env.OPENSKYDIVE_LOG_DIR || platform.stateDir(), "app-settings.json")) { // AppPrefs.StateDir
  try { const p = JSON.parse(readFileSync(file, "utf8")); return { iconClick: p.IconClick ?? "", listenOnOpen: p.ListenOnOpen === true }; } catch { return { iconClick: "", listenOnOpen: false }; } // AppPrefs defaults
}
let reader = null;
/** Tests replace the reader of the app's stored values; null restores the platform's. */
export const setIconClickReader = (fn) => { reader = fn; };

/** What an icon click does now, as one clause for the model. */
export function iconClickNow(os = platform.name) {
  const s = (reader ?? (os === "win32" ? readWin : readMac))();
  const listens = s.iconClick === "voice" || (s.iconClick !== "type" && s.listenOnOpen);
  const what = listens ? "starts listening at once" : "opens the bar ready for typing";
  const why = s.iconClick === "voice" || s.iconClick === "type" ? "set by the user" : `the default: it follows listen_on_open, which is ${s.listenOnOpen ? "on" : "off"}`;
  return `a click on ${where(os === "win32")} ${what} (${why})`;
}

/** icon_click's value -> {current} | {value (the link's iconClick), said} | {error}. */
export function iconClickChange(v, os = platform.name) {
  if (!ICON_CLICKS.includes(v)) return { error: `icon_click must be one of ${ICON_CLICKS.join(", ")}` };
  if (v === "current") return { current: `${iconClickNow(os)}; tell the user in one short sentence in their language` };
  const said = v === "voice" ? "starts listening" : v === "type" ? "opens the bar for typing" : "back to the default (follows listen_on_open)";
  return { value: v === "default" ? "" : v, said: `icon click: ${said}` };
}
