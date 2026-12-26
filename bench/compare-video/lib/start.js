// Start state (founder 2026-12-26): every tool's take of a task starts from the same screen. A scenario names
// the windows that must show in the recorded region before the instruction (`startWindows`, bundle ids;
// default: its first app; [] for a task that starts on the bare desktop). An app opened with `open -g` can
// put its window up after park() ran (System Settings' Appearance pane, a new Pages document), or a window can
// sit off the left edge (QuickTime, round sky-rep2): wait for it, park it again, and void the take when it
// is still missing or outside, before anything is spent on the tool.
import { PARK, RECT } from "./clean.js";
import { apps, hidePids, overlaps, setWindowFrame, unhidePids, windowFrame, windows } from "./mac.js";
import { sleep } from "./sh.js";

// Accessibility still reports the frame of a hidden app's window (html-page, osd059-rep1 2026-12-26: Safari
// "inside", nothing on screen), so the window must also be in the on-screen window list.
const onScreen = async (pid) => (await windows()).some((w) => w.pid === pid && w.layer === 0 && w.alpha > 0 && overlaps(w, RECT));
const inside = (f) => Boolean(f) && f.x >= RECT.x - 2 && f.y >= RECT.y - 2 && f.x < RECT.x + RECT.w - 100 && f.y < RECT.y + RECT.h - 100;
export const startBundles = (scenario) => (scenario.startHidden ? [] : scenario.startWindows ?? scenario.apps.slice(0, 1));

// `startHidden` (founder 2026-12-26: OpenSkydive and Freefall start as the chosen Skydive take did): the task's
// apps are set up as usual, then hidden, so the take starts on the bare desktop. The hidden pids join
// state.hidden, which restore() shows again after the take.
async function hideStartApps(scenario, state) {
  const pids = (await apps()).filter((a) => scenario.apps.includes(a.bundle) && !a.hidden && a.pid > 0).map((a) => a.pid);
  if (!pids.length) return;
  await hidePids(pids);
  if (state) state.hidden = [...(state.hidden ?? []), ...pids];
  await sleep(500);
}
// Share of a window's area inside the recorded region.
const insideShare = (w) => (Math.max(0, Math.min(w.x + w.w, RECT.x + RECT.w) - Math.max(w.x, RECT.x)) *
  Math.max(0, Math.min(w.y + w.h, RECT.y + RECT.h) - Math.max(w.y, RECT.y))) / Math.max(1, w.w * w.h);
// Task windows on screen with at least half of their area in the region (a sliver at the edge does not count).
export async function resultShown(scenario) {
  const pids = new Set((await apps()).filter((a) => scenario.apps.includes(a.bundle)).map((a) => a.pid));
  return (await windows()).filter((w) => pids.has(w.pid) && w.layer === 0 && w.alpha > 0 && insideShare(w) >= 0.5).map((w) => w.owner);
}
async function shownStartApps(scenario) {
  const pids = new Set((await apps()).filter((a) => scenario.apps.includes(a.bundle)).map((a) => a.pid));
  return (await windows()).filter((w) => pids.has(w.pid) && w.layer === 0 && w.alpha > 0 && overlaps(w, RECT)).map((w) => w.owner);
}

// Returns the problems ([] when every start window is in the region).
export async function startWindows(scenario, { wait = 10000, state } = {}) {
  const bad = [];
  if (scenario.startHidden) {
    // An app the queue has just launched can open its window after the first hide (Freefall ff4-rep1 keynote,
    // MBP 2026-12-26): hide again until no task window shows, for up to 6 s.
    let shown = [];
    for (const end = Date.now() + (wait ? 6000 : 0); ;) {
      if (wait) await hideStartApps(scenario, state);
      shown = await shownStartApps(scenario);
      if (!shown.length || Date.now() >= end) break;
      await sleep(300);
    }
    if (shown.length) bad.push(`the start is the bare desktop, but ${[...new Set(shown)].join(", ")} shows a window`);
  }
  for (const b of startBundles(scenario)) {
    let f = await windowFrame(b);
    for (const end = Date.now() + wait; !f && Date.now() < end; f = await windowFrame(b)) await sleep(500);
    if (f && !inside(f)) { await setWindowFrame(b, PARK); f = await windowFrame(b); }
    if (!inside(f)) { bad.push(`${b} ${f ? `at ${f.x},${f.y}` : "has no window"}`); continue; }
    const app = (await apps()).find((x) => x.bundle === b);
    if (app?.hidden && wait) { await unhidePids([app.pid]); await sleep(500); }
    if (!app || !(await onScreen(app.pid))) bad.push(`${b} has a window at ${f.x},${f.y} but it is not on screen${app?.hidden ? " (app hidden)" : ""}`);
  }
  if (scenario.startCheck) bad.push(...(await scenario.startCheck()));
  return bad;
}
