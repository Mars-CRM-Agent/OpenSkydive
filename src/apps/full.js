// Does an app's window fill the screen? Read from the system before a full screen key, which is a toggle, or a page
// zoom is let through (agent/aim-rules.js). {full, fills}: full is full screen; fills is also a maximized window, whose
// taskbar stays. null when it cannot be told.
import { macFullScreen, macState } from "./show-mac.js";
import { runningWin } from "./win-probe.js";
import { sameApp } from "./resolve.js";

const SLACK = 8; // a maximized window reaches a few pixels past its screen

function winFull(app, live) {
  const w = live.apps.find((a) => sameApp(a, app))?.windows.find((x) => !x.min && !x.cloaked);
  if (!w) return null;
  const cx = w.x + w.width / 2, cy = w.y + w.height / 2;
  const s = live.screens.find((d) => cx >= d.x && cx < d.x + d.width && cy >= d.y && cy < d.y + d.height);
  if (!s) return null;
  const wide = w.width >= s.width - SLACK, full = wide && w.height >= s.height - SLACK;
  return { full, fills: full || (wide && w.height >= s.height * 0.88) };
}

export async function fullState(app, { os = process.platform, state = macState, list = runningWin } = {}) {
  if (os === "win32") return winFull(app, await list());
  const s = await state(app.id);
  return s.running && s.windows ? { full: s.full, fills: s.full } : null;
}

const SETTLE_MS = 2500; // the full screen animation, then the new state

/** Make an app's window fill the screen and read it back: {ok, key, already}. press(id, key) presses a key in the app. */
export async function fillScreen(app, { os = process.platform, browser = false, full = (a) => fullState(a, { os }), enter = macFullScreen, press, now = Date.now, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) }) {
  const win = os === "win32", key = win ? (browser ? "f11" : "win+up") : "ctrl+cmd+f";
  const there = async () => { const s = await full(app).catch(() => null); return win ? !!s?.fills : !!s?.full; };
  const settled = async () => { for (const t0 = now(); now() - t0 < SETTLE_MS; await sleep(100)) if (await there()) return true; return there(); };
  if (await there()) return { ok: true, key, already: true };
  let set;
  if (win) await press(app.id, key); else set = (await enter(app.id))?.set;
  if (await settled()) return { ok: true, key, set };
  if (win) return { ok: false, key };
  await press(app.id, key); // an app whose window does not take the attribute; the key is a toggle, and it is read as not full
  return { ok: await settled(), key, set };
}
