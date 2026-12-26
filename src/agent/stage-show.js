// Trial, off by default (config agent.typedShow: true or OPENSKYDIVE_TYPED_SHOW=1; founder decision pending,
// 2026-12-27): a typed instruction in OpenSkydive's own bar still works in the background, but an app it works in
// that is hidden is unhidden first, so its window, and the result, can be seen. Nothing is activated: the front
// app, keyboard focus and pointer stay with the user. Spoken runs are staged in front instead (stage.js), and an
// outside agent's run (tasks.js, run.external) is never touched.
// `deps` (tests): unhide(app) -> Promise<"unhid" | "visible" | "absent">, log(s).
import { jxa } from "../osa/pool.js";
import { platform } from "../platform/index.js";
import { shownApp, spoken } from "./stage.js";

export const typedShowOn = (settings, env = process.env) =>
  (env.OPENSKYDIVE_TYPED_SHOW ? env.OPENSKYDIVE_TYPED_SHOW !== "0" : settings?.typedShow === true);

// macOS: NSRunningApplication.unhide shows a hidden app's windows without activating it. Matched by name or
// bundle id; an app that is not running is left alone (the step that needs it launches it, open -g).
const UNHIDE = `ObjC.import('AppKit');
function run(argv) {
  const want = argv[0].toLowerCase().replace(/\\.app$/, '');
  const apps = $.NSWorkspace.sharedWorkspace.runningApplications;
  for (let i = 0; i < apps.count; i++) {
    const a = apps.objectAtIndex(i);
    const name = ObjC.unwrap(a.localizedName) || '', id = ObjC.unwrap(a.bundleIdentifier) || '';
    if (name.toLowerCase() !== want && id.toLowerCase() !== want) continue;
    if (!a.hidden) return 'visible';
    a.unhide;
    return 'unhid';
  }
  return 'absent';
}`;
const unhideDarwin = (app) => jxa(UNHIDE, [app], { timeout: 5000 }).then((out) => String(out).trim());

export class Show {
  constructor({ unhide = unhideDarwin, log = () => {} } = {}) { Object.assign(this, { unhide, log }); this.seen = new Set(); }

  /** Before a tool call: unhides the app it acts on, once per app and run. Never throws, never refuses. */
  async before(name, args = {}) {
    const app = shownApp(name, args);
    if (!app || this.seen.has(app)) return null;
    this.seen.add(app);
    try {
      const r = await this.unhide(app);
      if (r === "unhid") this.log(`show: unhid ${app} (typed task; focus stays with the user)`);
    } catch (e) { this.log(`show: could not unhide ${app}: ${e.message}`); }
    return null;
  }
}

/** A typed run from the bar unhides the apps it works in (trial switch on, macOS only). */
export function typedStart(run, context, settings, deps = {}, { os = platform.name, env = process.env } = {}) {
  if (spoken(context) || run.external || typeof run.gate === "undefined" || os !== "darwin" || !typedShowOn(settings, env)) return;
  run.show = new Show({ log: (s) => run.rt?.log?.(s), ...deps });
  const gate = run.gate;
  run.gate = async (name, args, signal) => { await run.show.before(name, args); return gate ? gate(name, args, signal) : null; };
}
