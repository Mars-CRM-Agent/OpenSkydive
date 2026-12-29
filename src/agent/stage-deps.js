// What stage.js needs from this system: the app in front and a way to bring one up. Raising is the host's one
// foreground action, as for activate_app and front.js: a window raise where the executor has one (Windows),
// else the platform's foreground open (macOS `open`, which activates a running app and launches one that is not).
import { platform } from "../platform/index.js";
import { Stage, stagedGate } from "./stage.js";
import { openApp } from "./tools.js";
import { frontApp } from "../executor/pen.js";
import { ForegroundWatch } from "../executor/front-win.js";

let watch = null; // Windows: one watcher for the service (front-win.js)

export function stageDeps(rt, { os = platform.name } = {}) {
  const front = os === "win32" ? () => (watch ??= new ForegroundWatch()).front() : () => frontApp();
  const raise = (app) => rt.run(async () => {
    const x = rt.engine?.x;
    let raised = false;
    if (x?.raise) { try { raised = await x.raise(app); } catch (e) { rt.log?.(`stage: raise ${app}: ${e.message}`); } }
    if (!raised) await openApp(app, { front: true });
  }, { reset: false, exclusive: true, label: `OpenSkydive show ${app} (voice task, foreground)` });
  // The window a run picked among the app's documents (winrows.js): raise() brings that one up (`window` follows `bind`).
  const bound = (app) => { const x = rt.engine?.x; return x?.winRows?.chosen?.(x.bindings, app) ?? null; };
  return { front, raise, bound, log: (s) => rt.log?.(s) };
}

/** Voice tasks show each step in front (stage.js): the run's gate brings the app of every step up first. `deps` is
 *  the runtime, or ready stage deps (tests). Runs without a gate slot (delegate, channel) are left as they are. */
export function stageRun(run, deps) {
  if (typeof run.gate === "undefined") return;
  run.stage = new Stage(deps?.front ? deps : stageDeps(deps));
  run.gate = stagedGate(run.stage, run.gate, (name, args) => run.behind?.(name, args));
}
