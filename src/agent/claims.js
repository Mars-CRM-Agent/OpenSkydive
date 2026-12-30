// Which task owns which app while several built-in runs work at once (sched.js). Lanes (src/lanes.js) order single
// requests; a claim keeps a whole task on its apps: a run that observes or acts in an app another unfinished run
// holds waits until that run ends, so two tasks never plan on each other's screens (founder 2026-12-25: never two
// tasks on one window). A plan that needs the desktop itself (the real mouse, a drawing, a foreground-only app such as
// WeChat: laneOf exclusive) also holds DESKTOP for the rest of its run, so foreground work goes to one task at a time.
// Unused until a second run starts: with one run every claim is its own.
import { laneOf } from "../tools.js";

export const DESKTOP = "*desktop*";
const PID = /^pid:\d+$/;

// One app goes by several names: its own ("TextEdit"), a Mac bundle id ("com.apple.TextEdit"), a path, a Windows image
// ("WINWORD.EXE") or a longer name ("Microsoft Word"). Each must give the same claim, or two tasks work in one app side
// by side: with "TextEdit" and "com.apple.TextEdit" two runs typed into each other's documents and undid each other's
// lines, then both reported done (scheduling bench three-in-one, Mac, 2026-12-30).
const ALIAS = { winword: "word", powerpnt: "powerpoint", calc: "calculator", calculatorapp: "calculator", mspaint: "paint",
  文本编辑: "textedit", 計算機: "calculator", 计算器: "calculator", 记事本: "notepad", 画图: "paint" };
export function appKey(app) {
  let s = String(app ?? "").trim().toLowerCase().split(/[\\/]/).filter(Boolean).pop() ?? "";
  s = s.replace(/\.(?:app|exe)$/, "");
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(s)) s = s.split(".").pop(); // a bundle id: its last part
  s = s.replace(/^microsoft\s+/, "");
  return ALIAS[s] ?? s;
}

const live = (r) => r && !r.result && !r.stopped;

export class AppClaims {
  constructor() {
    this.held = new Map(); // key -> run
    this.waits = new Map(); // run id -> key it waits for
  }

  // Waits until `run` may use `app` (a name, DESKTOP or "pid:<n>"), then holds it for the rest of the run. Throws when
  // waiting would deadlock (the owner waits for an app this run holds) or when `signal` aborts.
  async hold(app, run, signal) {
    const k = app === DESKTOP || PID.test(app) ? app : appKey(app);
    if (!k) return;
    for (;;) {
      const owner = this.held.get(k);
      if (!live(owner) || owner === run) { this.held.set(k, run); return; }
      const theirs = this.waits.get(owner.id);
      if (theirs && this.held.get(theirs) === run) throw new Error(`${app} is in use by another task, which waits for this one`);
      this.waits.set(run.id, k);
      run.status?.("acting", `waiting for ${app === DESKTOP ? "the screen" : app}: another task is using it`);
      try { await untilEnd(owner, signal); } finally { this.waits.delete(run.id); }
    }
  }

  release(run) {
    for (const [k, r] of this.held) if (r === run) this.held.delete(k);
    this.waits.delete(run.id);
  }

  owners() { return Object.fromEntries([...this.held].filter(([, r]) => live(r)).map(([k, r]) => [k, r.id])); }
}

// Resolves when `run` has a result (polled: an AgentRun has no end event of its own), rejects when `signal` aborts.
function untilEnd(run, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("stopped"));
    const t = setInterval(() => { if (!live(run)) { clearInterval(t); signal?.removeEventListener("abort", stop); resolve(); } }, 100);
    const stop = () => { clearInterval(t); reject(signal.reason ?? new Error("stopped")); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

// The process of a running app, asked of the executor (its own name matching: localized names, Start menu names),
// or 0 when it is not running or the executor cannot tell. A name the alias list does not know ("文本编辑" on an
// English system, "Word" against "WINWORD.EXE") still meets its other names here once the app runs.
async function pidOf(rt, app) {
  try { return Number((await rt?.executor?.op?.("pid", { app }, 1500))?.pid) || 0; } catch { return 0; }
}

// The claims an observe or act of a built-in run needs before it runs (loop.js); nothing when no scheduler is on.
export async function holdFor(run, app, plan, signal) {
  const claims = run.rt?.claims;
  if (!claims || !app) return;
  if (plan && laneOf("act", plan).exclusive) await claims.hold(DESKTOP, run, signal);
  await claims.hold(app, run, signal);
  if (app === DESKTOP) return;
  const pid = await pidOf(run.rt, app);
  if (pid) await claims.hold(`pid:${pid}`, run, signal);
}
