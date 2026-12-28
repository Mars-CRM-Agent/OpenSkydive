// A plan in a guarded app (keyguard.js: WeChat) runs through the foreground route: the same engine
// over an executor whose click, type and key go to a FrontSession (executor/front-input.js), which
// brings the app to the front at the first input step and gives the front, the pointer and the
// clipboard back when the plan ends. Reads (frames, OCR, AX, waits) stay in the background.
import { FrontSession } from "./executor/front-input.js";
import { FrontSessionWin } from "./executor/front-session-win.js";
import { platform } from "./platform/index.js";
import { appWindows, capturesBlocked, isMainTitle, topWindowId } from "./wintitles.js";

// The executor can drive an app in the foreground: the native helper on macOS or Windows (it keeps
// the window of the last frame), or any executor that brings its own frontSession (tests).
export function canFront(x) {
  if (typeof x?.frontSession === "function") return true;
  return ["darwin", "win32"].includes(platform.name) && x?.windows instanceof Map && typeof x.lastSize === "function" && typeof x.windowFrame === "function";
}

// Started on the first input step. Click pixels are in the last frame captured of the app, as in draw.
// With a window title the session drives that window (no clicks: no frame of it to measure them on)
// and checks before every key that the window still carries that title.
async function openSession(x, app, title) {
  // With captures blocked nobody can see which chat the main window has open, so keys sent there
  // could reach anyone.
  if (!title && capturesBlocked(await (x.appWindows ?? appWindows)(app))) {
    throw new Error(`${app} blocks screenshots, so the chat open in its main window cannot be checked; nothing was sent. Send with window set to the chat's own window title; if it has none, ask the user to double-click the chat in the chat list to open it in its own window`);
  }
  if (title && isMainTitle(title)) throw new Error(`${JSON.stringify(title)} is ${app}'s main window, not one chat's own window; nothing was sent`);
  if (typeof x.frontSession === "function") return x.frontSession(app, title ? { window: title } : undefined);
  if (title) return titledSession(x, app, title);
  if (!x.lastSize(app)) await x.frame(app);
  const size = x.lastSize(app);
  if (!size) throw new Error(`no window of ${app} to act in; nothing was sent`);
  await x.reset();
  return newSession(app, { size, window: x.windows.get(app) ?? (await x.windowFrame(app)) }).start();
}

async function titledSession(x, app, title) {
  const q = JSON.stringify;
  const wins = await appWindows(app);
  const w = wins.find((v) => v.title === title);
  if (!w) {
    const open = wins.filter((v) => v.onscreen).map((v) => q(v.title)).join(", ") || "none";
    throw new Error(`${app} has no window titled ${q(title)} (its windows: ${open}); open the chat as its own window first (double-click it in the chat list); nothing was sent`);
  }
  await x.reset();
  let session = null;
  const check = async () => {
    const now = (await appWindows(app, session.drv)).find((v) => v.id === w.id);
    if (!now || now.title !== title) throw new Error(`the ${app} window is no longer titled ${q(title)}; nothing more was sent`);
    // Another window of the app (the main one, another chat) may hold the keyboard.
    if ((await topWindowId(session.frame.pid, session.drv)) !== w.id) throw new Error(`the ${app} window ${q(title)} is not the app's front window; nothing more was sent`);
  };
  session = newSession(app, { window: w, deps: { check } });
  return session.start();
}

// Windows: the same session over SendInput (executor/front-session-win.js); its PowerShell process also reads
// the window titles for check, so a key does not wait for a new process.
const newSession = (app, opts) => (platform.name === "win32" ? new FrontSessionWin(app, opts) : new FrontSession(app, opts));

// What came back after the plan: the previous front app, the pointer and the clipboard, each unless
// the session says it could not be put back.
export function restoredWords(session) {
  const all = [["the previous front app", session.restored !== false], ["the pointer", true], ["the clipboard", session.clipboardRestored !== false]];
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);
  const back = all.filter(([, ok]) => ok).map(([w]) => w);
  const lost = all.filter(([, ok]) => !ok).map(([w]) => w);
  return `${list(back)} ${back.length > 1 ? "were" : "was"} restored${lost.length ? `, but ${list(lost)} could not be brought back` : ""}`;
}

export async function frontPlan(engine, args, hooks = {}) {
  const x = engine.x;
  let session = null;
  const open = async () => (session ??= await openSession(x, args.app, args.window));
  const fx = Object.create(x);
  // The payment check stands in front of this route too (consent/guard.js): it asks before the app comes forward.
  const checked = (name, send) => async (app, arg) => (x.checkStep ? x.checkStep(name, app, [arg], ([a]) => send(a)) : send(arg));
  fx.click = checked("click", async (target) => { await (await open()).click(target); return "ok"; });
  if (args.window) await x.draftInto?.(args.app, { to: args.window, sure: true }); // openSession checks that title before anything is sent
  fx.type = checked("type", async (text) => (await open()).type(text));
  fx.key = checked("key", async (spec) => (await open()).key(spec));
  // One paste per type step: chunks would be separate cmd+V presses for nothing.
  const sub = new engine.constructor(fx, engine.vision, { pollMs: engine.pollMs, typeChunkSize: 1_000_000 });
  sub.front = true;
  let res = null;
  try {
    res = await sub.plan(args, hooks);
    return res;
  } finally {
    await session?.end();
    if (session && res) {
      res.foreground = `${args.app} was in front for this plan; ${restoredWords(session)}`;
    }
  }
}
