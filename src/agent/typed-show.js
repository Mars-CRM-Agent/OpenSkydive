// A typed instruction in OpenSkydive's own command bar works in the background, and the user still sees its result
// (founder 2026-12-27, item 1067): an app the run works in that is hidden or minimized is shown again, without
// activating it. The front app, keyboard focus and pointer stay with the user, so typing elsewhere goes on
// undisturbed; a window shown this way may sit behind the one in front, which keeps the front.
//   - Spoken instructions (context.input "voice") are left to the voice path, which works in front of the user.
//   - An outside agent's run (tasks.js, the channel) never comes through here and shows nothing.
//   - High-risk apps (password managers, terminals, consent UI; highrisk.js) are never shown: showing one would show
//     its contents.
// macOS: before the first step in an app, NSRunningApplication.unhide and AXMinimized false on its window when every
// window is minimized. Windows: unless stopped, when the run ends, the helper's "window" op restores a minimized window with
// SW_SHOWNOACTIVATE (native-win/src/win/router.rs unminimize), for each app the run worked in that still runs.
// `deps` (tests): show(app) -> Promise<"shown" | "visible" | "absent" | ...>, highRisk(app), log(s).
import { withConsentScope, consentScope } from "../consent/gate.js";
import { jxa } from "../osa/pool.js";
import { platform } from "../platform/index.js";
import { highRiskApp } from "../executor/highrisk.js";

// Tools that act on `args.app`; open_app is left out, since it decides itself how an app opens.
const ACTS = new Set(["activate_app", "observe", "click", "type_text", "press_key", "scroll", "wait_for", "fill_password"]);
// macOS native tools (native-tools/) carry no `app`: each always works in one app.
export const NATIVE_APP = { keynote: "Keynote", quicktime: "QuickTime Player", shortcuts: "Shortcuts", numbers: "Numbers", pages: "Pages", textedit: "TextEdit", reminders: "Reminders" };
/** The app a tool call works in, or "" when it names none. */
export const workedApp = (name, args) => (ACTS.has(name) && typeof args?.app === "string" ? args.app.trim() : NATIVE_APP[name] ?? "");

/** Off only when OPENSKYDIVE_TYPED_SHOW=0 or config agent.typedShow false. */
export const typedShowOn = (settings, env = process.env) =>
  (env.OPENSKYDIVE_TYPED_SHOW !== undefined ? env.OPENSKYDIVE_TYPED_SHOW !== "0" : settings?.typedShow !== false);

const SHOW_MAC = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function attr(el, name) { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(name), r) === 0 ? r[0] : null; }
const yes = (v) => { try { return v ? Boolean(ObjC.unwrap(ObjC.castRefToObject(v))) : false; } catch (e) { return false; } };
function run(argv) {
  const want = argv[0].toLowerCase().replace(/\\.app$/, ''), apps = $.NSWorkspace.sharedWorkspace.runningApplications;
  for (let i = 0; i < apps.count; i++) {
    const a = apps.objectAtIndex(i), name = ObjC.unwrap(a.localizedName) || '', id = ObjC.unwrap(a.bundleIdentifier) || '';
    if (name.toLowerCase() !== want && id.toLowerCase() !== want) continue;
    const did = [];
    if (a.hidden) { a.unhide; did.push('unhid'); }
    const ax = $.AXUIElementCreateApplication(a.processIdentifier); $.AXUIElementSetMessagingTimeout(ax, 1.0);
    const list = attr(ax, 'AXWindows'), W = list ? ObjC.castRefToObject(list) : null, wins = [];
    if (W) for (let j = 0; j < W.count; j++) wins.push(W.objectAtIndex(j));
    if (wins.length && wins.every((w) => yes(attr(w, 'AXMinimized')))) {
      $.AXUIElementSetAttributeValue(wins[0], $('AXMinimized'), $.NSNumber.numberWithBool(false)); did.push('unminimized');
    }
    return did.length ? did.join('+') : 'visible';
  }
  return 'absent';
}`;
const showMac = (app) => jxa(SHOW_MAC, [app], { timeout: 5000 }).then((out) => String(out).trim());

// Windows: restore a minimized window without activating it, only when the app still runs (pid never launches).
const showWin = (executor, signal) => async (app) => {
  if (!executor?.op) return "absent";
  const { pid } = await executor.op("pid", { app }, 3000).catch(() => ({}));
  if (!pid || signal.aborted) return "absent";
  // A browser can close while the PID request is in flight. Never launch its replacement.
  const result = await withConsentScope({ ...consentScope(), signal }, () => executor.op("window", { app, if_running_pid: pid }, 15000));
  return result?.absent ? "absent" : "restored";
};

export class TypedShow {
  constructor({ show, highRisk = (app) => highRiskApp(app), log = () => {}, stopped = () => false } = {}) {
    Object.assign(this, { show, highRisk, log, stopped });
    this.seen = new Set(); // apps already shown (macOS) or to show at the end (Windows)
  }

  /** Notes the app a step works in; `now` shows it at once. Never throws, never refuses. */
  async note(name, args = {}, now = true) {
    const app = workedApp(name, args);
    if (!app || this.seen.has(app)) return null;
    this.seen.add(app);
    if (now) await this.showOne(app);
    return null;
  }

  async showOne(app) {
    try {
      if (this.stopped() || await this.highRisk(app) || this.stopped()) return;
      const r = await this.show(app);
      if (!this.stopped() && r !== "visible" && r !== "absent") this.log(`show: ${r} ${app} (typed task; focus stays with the user)`);
    } catch (e) { if (!this.stopped()) this.log(`show: could not show ${app}: ${e.message}`); }
  }

  /** Shows every app noted, once (Windows, at the end of the run). */
  async all() {
    for (const app of this.seen) {
      if (this.stopped()) break;
      await this.showOne(app);
    }
  }
}

/** A typed run from the bar shows the apps it works in. Spoken runs and runs with no gate slot are left alone. */
export function typedStart(run, context, settings, deps = {}, { os = platform.name, env = process.env } = {}) {
  if (context?.input === "voice" || run.external || typeof run.gate === "undefined" || !typedShowOn(settings, env)) return;
  if (os !== "darwin" && os !== "win32") return;
  const win = os === "win32";
  const restore = win ? new AbortController() : null;
  const stopped = () => win && (restore.signal.aborted || run.stopped || run.result?.state === "stopped");
  run.typedShow = new TypedShow({ show: win ? showWin(run.rt?.executor, restore.signal) : showMac, log: (s) => run.rt?.log?.(s), stopped, ...deps });
  const gate = run.gate;
  run.gate = async (name, args, signal) => { await run.typedShow.note(name, args, !win); return gate ? gate(name, args, signal) : null; };
  if (win) {
    // The result is published before finally runs. A Stop during cleanup must still reach it.
    run.typedShow.cancel = () => restore.abort(new Error("stopped"));
    const start = run.start.bind(run);
    run.start = (...a) => start(...a).finally(() => { if (!stopped()) return run.typedShow.all(); });
  }
}
