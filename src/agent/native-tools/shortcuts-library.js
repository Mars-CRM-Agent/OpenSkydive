// Shortcuts library readback, action-count refresh and running, through AppleScript.
//
// Measured on macOS 27.2.1 (item 690, 2026-12-28): a signed .shortcut imported with "Add Shortcut" keeps its
// actions, but its stored action count stays 0 and the open Shortcuts window lists "0 actions". Asking
// Shortcuts Events for the count computes and stores it; Shortcuts only shows it after its next launch, and a
// launch before the count is stored lists 0 again (MBP reps: relaunch alone listed 1 in 3 of 4). So: have
// Shortcuts Events store the count, then relaunch Shortcuts in the background and read the count from it.
// `shortcuts run` from a background service hangs even on a text-only shortcut, while Shortcuts Events runs the
// same shortcut in under a second.
import { asq, exec, osascript } from "./sh.js";

const APP = "com.apple.shortcuts";
const EVENTS = `application id "com.apple.shortcuts.events"`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// The action count Shortcuts lists for `name` (from Shortcuts Events with events: true, which also stores it);
// null when no shortcut has that name.
export async function libraryActionCount(name, run = exec, { events = false } = {}) {
  try {
    const target = events ? EVENTS : `application id ${asq(APP)}`;
    const out = await osascript(`tell ${target} to get action count of shortcut ${asq(name)}`, 10000, run);
    const n = Number.parseInt(String(out).trim(), 10);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

const isRunning = async (run) =>
  String(await osascript(`application id ${asq(APP)} is running`, 5000, run).catch(() => "false")).trim() === "true";

// Have Shortcuts Events store the count, then quit Shortcuts and start it again in the background so its list
// loads it, and poll the count. Shortcuts restores its windows on the next launch; the relaunch takes no focus.
async function until(fn, wait, pollMs, pollFor) {
  let v = null;
  for (let waited = 0; waited < pollFor; waited += pollMs) {
    v = await fn();
    if (v == null || v > 0) break;
    await wait(pollMs);
  }
  return v;
}

export async function refreshActionCount(name, run = exec, { wait = pause, tries = 2, pollMs = 500, pollFor = 12000 } = {}) {
  let count = 0;
  for (let t = 0; t < tries && count === 0; t++) {
    if ((await until(() => libraryActionCount(name, run, { events: true }), wait, pollMs, pollFor)) == null) return null;
    await osascript(`tell application id ${asq(APP)} to quit`, 10000, run).catch(() => {});
    for (let i = 0; i < 40 && (await isRunning(run)); i++) await wait(200);
    await run("/usr/bin/open", ["-g", "-b", APP], { timeout: 15000 }).catch(() => {});
    await wait(pollMs);
    count = await until(() => libraryActionCount(name, run), wait, pollMs, pollFor);
  }
  return count;
}

const TIMEOUT_RE = /-1712|timed? ?out/i;

// Run a shortcut through Shortcuts Events. A shortcut that shows its own window (Show Content, an alert)
// keeps running until the person closes it: report that instead of an error.
export async function runViaEvents(name, run = exec, timeoutS = 25) {
  const script = `with timeout of ${timeoutS} seconds\ntell ${EVENTS} to run shortcut ${asq(name)}\nend timeout`;
  try {
    const out = String(await osascript(script, (timeoutS + 5) * 1000, run)).trim();
    return { text: out && out !== "missing value" ? `ok: ran "${name}": ${out}` : `ok: ran "${name}"` };
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (TIMEOUT_RE.test(msg)) return { text: `ok: started "${name}"; it is still running after ${timeoutS} s, probably waiting on a window it shows` };
    return { text: `error: could not run "${name}": ${msg.slice(0, 200)}` };
  }
}
