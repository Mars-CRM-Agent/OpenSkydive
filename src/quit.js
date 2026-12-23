// The {quit: true} step: quit the plan's app as its Quit menu command does, so every window and tab
// closes (native helper op `quit`, macOS). A pressed cmd+q goes the same way where the executor can
// quit: a background app ignores the chord (Chromium browsers want it held), and models keep
// pressing it to close an app. On macOS an app with one of its menus open ignores the quit request
// while the menu tracks, so an app still up after the first request gets one Escape and a second
// request (`x.quitEscape`). On Windows the helper closes the app's windows, and an app still up has
// most likely shown its own question (exit or minimize to tray? save?): Escape would cancel that
// question and a second close would raise it again, so the first answer stands and the question
// stays on screen for the planner to observe and answer.
const QUIT_CHORD = /^(cmd|command|super|meta)\+q$/i;
// After an app answered "still running", asking it again this soon only waits once more and
// re-raises the same question: the step fails at once and points at the question instead.
export const QUIT_ASKED_MS = 60_000;
const asked = new WeakMap(); // executor -> Map(lower-cased app -> {at, name})

export const isQuitStep = (step, x) => "quit" in step || ("key" in step && !!x?.canQuit && QUIT_CHORD.test(String(step.key).replace(/\s+/g, "")));

const stillRunning = (name, waited, escaped) => new Error(`${name} is still running ${waited} s after it was asked to quit${escaped ? ", also after Escape" : ""}: ` +
  "it is most likely asking something first (exit or minimize to tray? unsaved changes? close all tabs?). Observe it and answer that dialog; " +
  "do not call quit_app on it again. Until it quits, do not tell the user it is closed");

export async function quitStep(x, app, on, now = Date.now) {
  await on("quit", null, null, app);
  if (!x.canQuit || !x.quit) throw new Error("quitting an app is not available with this executor: click its window's close button instead");
  if (!asked.has(x)) asked.set(x, new Map());
  const memo = asked.get(x), key = String(app).toLowerCase(), last = memo.get(key);
  if (last && now() - last.at < QUIT_ASKED_MS) {
    throw new Error(`${last.name} was asked to quit ${Math.round((now() - last.at) / 1000)} s ago and was still running, so it is not asked again: ` +
      "it is most likely showing a question (exit or minimize to tray? save?). Observe it and answer that dialog. Until it quits, do not tell the user it is closed");
  }
  let r = await x.quit(app), escaped = false;
  if (r.state === "running" && x.key && x.quitEscape) {
    escaped = true;
    try { await x.key(app, "Escape"); r = await x.quit(app); } catch { /* keep the first answer */ }
  }
  if (r.state === "running") {
    memo.set(key, { at: now(), name: r.name ?? app });
    throw stillRunning(r.name ?? app, Math.round((r.waited_ms ?? 5000) / 1000), escaped);
  }
  memo.delete(key);
  if (r.state === "not-running") return `${app} was not running: nothing to quit`;
  return `quit ${r.name ?? app}: all its windows and tabs are closed and it is no longer running`;
}
