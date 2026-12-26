// Taking back the window changes of a request the user calls wrong ("你搞错了，是浏览器全屏"): the app put into full
// screen leaves it, the command bar gets its size back, an app put away comes back. The program does it before the
// planner starts, from what the run recorded, so the wrong app is the one put right and the planner has only the
// right one left to do.
import { macLeaveFull, macState } from "./show-mac.js";
import { winMaximize } from "./full.js";

const chord = (k) => String(k ?? "").toLowerCase().replace(/\s+/g, "").split("+").map((p) => ({ control: "ctrl", command: "cmd", super: "cmd", win: "cmd", meta: "cmd", option: "alt", globe: "fn" })[p] ?? p).sort().join("+");
const FULL = { darwin: ["cmd+ctrl+f", "f+fn"], win32: ["f11", "cmd+up"] };
const AWAY = { darwin: ["cmd+h", "alt+cmd+h", "cmd+m", "alt+cmd+m"], win32: ["cmd+d", "cmd+m", "cmd+down", "alt+f9"] };
const list = (l) => l.map(chord);
const ZOOM = { darwin: ["cmd+=", "+cmd+", "=+cmd+shift", "cmd+plus", "cmd+equal"], win32: ["ctrl+=", "ctrl+plus", "ctrl+equal", "=+ctrl+shift"] };
export const isFullKey = (key, os = process.platform) => list(FULL[os] ?? FULL.darwin).includes(chord(key));
/** win+up maximizes a window and win+down puts it back: true, false, or null for any other key. */
export const maximizes = (key) => ({ up: true, down: false })[/^win(?:dows)?\s*\+\s*(up|down)$/i.exec(String(key ?? "").trim())?.[1]?.toLowerCase()] ?? null;
export const isAwayKey = (key, os = process.platform) => list(AWAY[os] ?? AWAY.darwin).includes(chord(key));
/** A page zoom that makes things larger (cmd+=, cmd+shift+=, cmd++). */
export const isZoomKey = (key, os = process.platform) => { const k = String(key ?? "").replace(/\+\+$/, "+plus"); return list(ZOOM[os] ?? ZOOM.darwin).includes(chord(k)); };

const keysOf = (a) => (Array.isArray(a?.keys) ? a.keys : a?.key ? [a.key] : []);

/** The window change a finished tool call made, for AppMemory.changed; null for any other call. */
export function changeOf(name, args, app, os = process.platform) {
  if (name === "resize_bar" && ["larger", "smaller"].includes(args?.change)) return { kind: "bar", change: args.change, steps: args.steps ?? 1 };
  if (name !== "press_key" || !app) return null;
  const key = keysOf(args).find((k) => isFullKey(k, os) || isAwayKey(k, os));
  return key ? { kind: isFullKey(key, os) ? "full" : "away", key, app } : null;
}

/** "先退出一下全屏" in a correction, when no key of ours made it full screen (the user or a click did): the apps that are. */
export async function leaveFull(apps, { os = process.platform, pressKey, full, leave = macLeaveFull }) {
  const done = [];
  for (const a of apps) {
    try {
      if (!(await full(a))?.full) continue;
      if (os === "darwin") { if (!(await leave(a.id))) continue; } else await pressKey(a.id, "f11");
      done.push(`${a.name} (${a.id}) is out of full screen`);
    } catch { /* the planner hears only what is really back */ }
  }
  return done;
}

const REACH_MS = 4000; // the switch to another Space, then the app's window list, then leaving full screen
/** Go to an app that is full on another Space and take it out: its windows are listed only once the switch is over. */
async function leaveThere(app, { showApp, leave, state, now, sleep }) {
  if (!(await showApp(app)).ok) return false;
  for (const t0 = now(); now() - t0 < REACH_MS; await sleep(100)) {
    if (await leave(app.id)) return true;
    const s = await state(app.id);
    if (s.windows && !s.full) return false;
  }
  return false;
}

/** Undo changes, newest first; answers one line per change that is really back, in words for the planner. */
export async function undoChanges(changes, { os = process.platform, resizeBar, pressKey, showApp, leave = macLeaveFull, state = macState, maximize = winMaximize, now = Date.now, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) }) {
  const done = [];
  for (const c of changes) {
    try {
      if (c.kind === "bar") { await resizeBar({ change: c.change === "larger" ? "smaller" : "larger", steps: c.steps }); done.push("the command bar has its earlier size"); }
      else if (c.kind === "full" && os === "darwin") {
        // Read first: the key is a toggle, so pressing it on an app already out of full screen would do it again.
        // A window on another Space is not in the app's window list, so it reads as not full: go to the app, then leave.
        let out = await leave(c.app.id), s = out ? null : await state(c.app.id);
        if (s?.running && !s.full && !s.windows) { out = await leaveThere(c.app, { showApp, leave, state, now, sleep }); s = await state(c.app.id); }
        if (out) done.push(`${c.app.name} (${c.app.id}) is out of full screen`);
        else if (s.windows && !s.full) done.push(`${c.app.name} (${c.app.id}) is not in full screen`);
      } else if (c.kind === "full") {
        if (chord(c.key) !== "cmd+up") await pressKey(c.app.id, c.key); else if (!(await maximize(c.app, false))) continue;
        done.push(`${c.app.name} (${c.app.id}) is out of full screen`);
      }
      else if (c.kind === "away" && (await showApp(c.app)).ok) done.push(`${c.app.name} (${c.app.id}) is back on screen`);
    } catch { /* the planner hears only what is really back */ }
  }
  return done;
}
