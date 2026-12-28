// Shortcuts library readback, action-count refresh and running, through Shortcuts Events (AppleScript).
//
// Measured on macOS 27.2 (item 690, 2026-12-28): a signed .shortcut imported with "Add Shortcut" keeps its
// actions, but the library's cached action count stays 0, so the list shows "0 actions" while Shortcuts stays
// open; Shortcuts recomputes it when it launches again. `shortcuts run` from a background service hangs
// even on a text-only shortcut, while Shortcuts Events runs the same shortcut in under a second.
import { asq, exec, osascript } from "./sh.js";

const APP = "com.apple.shortcuts";
const EVENTS = `application id "com.apple.shortcuts.events"`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// The action count the Shortcuts library stores for `name`; null when no shortcut has that name.
export async function libraryActionCount(name, run = exec) {
  try {
    const out = await osascript(`tell ${EVENTS} to get action count of shortcut ${asq(name)}`, 10000, run);
    const n = Number.parseInt(String(out).trim(), 10);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

const isRunning = async (run) =>
  String(await osascript(`application id ${asq(APP)} is running`, 5000, run).catch(() => "false")).trim() === "true";

// Quit Shortcuts and start it again in the background, so it recomputes the stored action count, then poll
// the count. Shortcuts restores its windows on the next launch; the relaunch never takes the focus.
export async function refreshActionCount(name, run = exec, { wait = pause, tries = 2, pollMs = 500, pollFor = 12000 } = {}) {
  let count = await libraryActionCount(name, run);
  for (let t = 0; t < tries && count === 0; t++) {
    await osascript(`tell application id ${asq(APP)} to quit`, 10000, run).catch(() => {});
    for (let i = 0; i < 40 && (await isRunning(run)); i++) await wait(200);
    await run("/usr/bin/open", ["-g", "-b", APP], { timeout: 15000 }).catch(() => {});
    for (let waited = 0; waited < pollFor; waited += pollMs) {
      await wait(pollMs);
      count = await libraryActionCount(name, run);
      if (count == null || count > 0) break;
    }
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
