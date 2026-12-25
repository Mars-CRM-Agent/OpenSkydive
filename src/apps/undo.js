// Taking back the window changes of a request the user calls wrong ("你搞错了，是浏览器全屏"): the app put into full
// screen leaves it, the command bar gets its size back, an app put away comes back. The program does it before the
// planner starts, from what the run recorded, so the wrong app is the one put right and the planner has only the
// right one left to do.
import { macLeaveFull, macState } from "./show-mac.js";

const chord = (k) => String(k ?? "").toLowerCase().replace(/\s+/g, "").split("+").map((p) => ({ control: "ctrl", command: "cmd", super: "cmd", win: "cmd", meta: "cmd", option: "alt", globe: "fn" })[p] ?? p).sort().join("+");
const FULL = { darwin: ["cmd+ctrl+f", "f+fn"], win32: ["f11", "cmd+up"] };
const AWAY = { darwin: ["cmd+h", "alt+cmd+h", "cmd+m", "alt+cmd+m"], win32: ["cmd+d", "cmd+m", "cmd+down", "alt+f9"] };
const list = (l) => l.map(chord);
export const isFullKey = (key, os = process.platform) => list(FULL[os] ?? FULL.darwin).includes(chord(key));
export const isAwayKey = (key, os = process.platform) => list(AWAY[os] ?? AWAY.darwin).includes(chord(key));

const keysOf = (a) => (Array.isArray(a?.keys) ? a.keys : a?.key ? [a.key] : []);

/** The window change a finished tool call made, for AppMemory.changed; null for any other call. */
export function changeOf(name, args, app, os = process.platform) {
  if (name === "resize_bar" && ["larger", "smaller"].includes(args?.change)) return { kind: "bar", change: args.change, steps: args.steps ?? 1 };
  if (name !== "press_key" || !app) return null;
  const key = keysOf(args).find((k) => isFullKey(k, os) || isAwayKey(k, os));
  return key ? { kind: isFullKey(key, os) ? "full" : "away", key, app } : null;
}

/** Undo changes, newest first; answers one line per change that is really back, in words for the planner. */
export async function undoChanges(changes, { os = process.platform, resizeBar, pressKey, showApp, leaveFull = macLeaveFull, state = macState }) {
  const done = [];
  for (const c of changes) {
    try {
      if (c.kind === "bar") { await resizeBar({ change: c.change === "larger" ? "smaller" : "larger", steps: c.steps }); done.push("the command bar has its earlier size"); }
      else if (c.kind === "full" && os === "darwin") {
        // Read first: the key is a toggle, so pressing it on an app already out of full screen would do it again.
        if (await leaveFull(c.app.id)) done.push(`${c.app.name} (${c.app.id}) is out of full screen`);
        else if (!(await state(c.app.id)).full) done.push(`${c.app.name} (${c.app.id}) is not in full screen`);
      } else if (c.kind === "full") { await pressKey(c.app.id, chord(c.key) === "cmd+up" ? "win+down" : c.key); done.push(`${c.app.name} (${c.app.id}) is out of full screen`); }
      else if (c.kind === "away" && (await showApp(c.app)).ok) done.push(`${c.app.name} (${c.app.id}) is back on screen`);
    } catch { /* the planner hears only what is really back */ }
  }
  return done;
}
