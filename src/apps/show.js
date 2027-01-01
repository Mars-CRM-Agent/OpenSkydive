// Put an app in front of the user and say truthfully whether it got there: showApp(app) -> {ok, now, launched, ms}.
// Success is read back from the system (the app in front is this one, with a window on screen), never assumed from
// a command that returned. The app comes from the inventory, so what opens is what the user named.
import { openApp } from "../agent/tools.js";
import { platform } from "../platform/index.js";
import { macRaise, macState } from "./show-mac.js";
import { winHost } from "./win-host.js";
import { familyOf, runningWin } from "./win-probe.js";
import { sameApp } from "./resolve.js";
import { keptHit } from "../agent/kept-apps.js";

const POLL_MS = 60;
const RAISE_AFTER_MS = 350; // `open` normally has the app up by then
const RAISE_EVERY_MS = 700; // again until it is up: an app still starting ignores a raise, and another may take the front meanwhile
const RUNNING_MS = 4000;
const LAUNCH_MS = 15000; // a cold start of a large app
const NO_WINDOW_MS = 1500; // in front but without a window: an app with none open (Finder, a menu-only app)

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

const macDeps = { open: openApp, state: macState, raise: macRaise };
async function showMac(app, { open, state, raise } = macDeps, { now, sleep, signal }) {
  const t0 = now(), launched = !app.running;
  await open(app.open ?? app.id, { front: true });
  let last = null, raised = 0, frontAt = 0, raiseAt = RAISE_AFTER_MS;
  for (;;) {
    if (signal?.aborted) throw new Error("cancelled");
    last = await state(app.id);
    if (last.front && last.onscreen > 0) return { ok: true, launched, ms: now() - t0, now: app.name };
    if (last.front) frontAt ||= now(); else frontAt = 0;
    const late = now() - t0;
    if (last.running && late > raiseAt) { raised++; last = await raise(app.id); raiseAt = now() - t0 + RAISE_EVERY_MS; continue; }
    if (frontAt && raised && last.minimized === 0 && now() - frontAt > NO_WINDOW_MS) return { ok: true, launched, noWindow: true, ms: late, now: app.name };
    if (late > (launched ? LAUNCH_MS : RUNNING_MS)) return { ok: false, launched, ms: late, now: last.frontName || null };
    await sleep(POLL_MS);
  }
}

// A window of `app`: its own, its package's, or, for a command line just started, a new window of any terminal (Windows
// Terminal hosts PowerShell and the Command Prompt, so their window is never their own).
const isTerminal = (a) => keptHit(a)?.kind === "terminal";
const ours = (a, app, had) => sameApp(a, app) || (!a.aumid && !!familyOf(a) && familyOf(a) === familyOf({ aumid: app.aumid ?? app.id }))
  || (!!had && isTerminal(app) && isTerminal(a) && a.windows.some((w) => !had.has(w.id)));

const winDeps = { open: openApp, list: runningWin, raise: (id) => winHost().ask(`raise ${id}`) };
async function showWin(app, { open, list, raise } = winDeps, { now, sleep, signal }) {
  const t0 = now(), launched = !app.running;
  const had = launched && isTerminal(app) ? new Set((await list()).windows.map((w) => w.id)) : null;
  if (launched) await open(app.open ?? app.id, { front: true });
  let opened = launched, live = null;
  for (;;) {
    if (signal?.aborted) throw new Error("cancelled");
    live = await list();
    const mine = live.apps.find((a) => ours(a, app, had));
    if (mine) {
      if (mine.id === live.front && !mine.windows.find((w) => w.app === live.front)?.min) return { ok: true, launched, ms: now() - t0, now: app.name };
      // The window last used first: visible, then minimized, then one on another virtual desktop (Windows goes there).
      const w = (had ? mine.windows.find((x) => !had.has(x.id)) : undefined) ?? mine.windows.find((x) => !x.min && !x.cloaked) ?? mine.windows.find((x) => x.min) ?? mine.windows[0];
      if ((await raise(w.id).catch(() => null))?.raised) return { ok: true, launched, ms: now() - t0, now: app.name };
    } else if (!opened) { opened = true; await open(app.open ?? app.id, { front: true }); } // it runs without a window (in the tray)
    if (now() - t0 > (opened ? LAUNCH_MS : RUNNING_MS)) return { ok: false, launched, ms: now() - t0, now: live.apps.find((a) => a.id === live.front)?.name ?? null };
    await sleep(opened ? 250 : POLL_MS);
  }
}

export function showApp(app, { os = platform.name, deps, now = Date.now, sleep = wait, signal } = {}) {
  return (os === "win32" ? showWin : showMac)(app, deps, { now, sleep, signal });
}
