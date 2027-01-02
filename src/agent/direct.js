// "打开欧卡", "切到微信", "把微信全屏", "bring Orca to the front" and nothing else: the program does it, with no planner. The name is
// matched against the apps this computer has (apps/resolve.js), the app is brought to the front, and the answer says
// what the system shows then. When two or three apps fit the name, it asks one question with their names, and the
// next words may answer it. "放大一点" and "全屏" with no name are about the app last worked in, or the one in front. "退下" alone sends the command bar away and touches no app. Everything else (a name no app has, a longer request, a website) goes to the planner,
// which starts with the same list (aim.js).
import { randomUUID } from "node:crypto";
import { appRequest, fullRequest, isCorrection, isDismissal, mend, saysWeb, sizeRequest } from "../apps/words.js";
import { findApp, norm, sameApp } from "../apps/resolve.js";
import { knownHighRisk } from "../executor/highrisk.js";
import { rejectLast } from "../apps/reject.js";
import { Aim, notFull, notShown } from "./aim.js";
import { MAC_BROWSERS, WIN_BROWSERS } from "./browser.js";
import { withContext } from "./thread.js";
import { directMayOpen, noteKept } from "./kept-apps.js";

const EXACT = new Set(["id", "name", "alias", "heard before"]);
const isBrowser = (a) => (a.id.toLowerCase() in MAC_BROWSERS) || WIN_BROWSERS.some((b) => [a.id, a.image, a.path].some((x) => String(x ?? "").toLowerCase().endsWith(b)));
const isKept = (a) => ["terminal", "password"].includes(knownHighRisk(a.id)?.kind ?? knownHighRisk(a.name)?.kind);
const isHighRiskApp = (a) => {
  const hit = knownHighRisk(a?.id) ?? knownHighRisk(a?.name);
  return Boolean(hit && hit.kind !== "browser");
};
const zhOf = (s) => /[\u3400-\u9fff]/.test(s);
const ORDER = [/^(?:第?一个?|1|first|the first(?: one)?|前者)$/i, /^(?:第?二个?|2|second|the second(?: one)?|后者)$/i, /^(?:第?三个?|3|third|the third(?: one)?)$/i];

/** The app that answers an open question ("第二个", "Orca", "是 Orca"), or null. */
export function answerTo(text, q, os) {
  if (!q) return null;
  const s = String(text ?? "").replace(/^(?:是|选|要|打开|切到|我要|我说的是|the|it's|open)\s*/i, "").replace(/[\s，,。.!！?？吧的]+$/g, "").trim();
  if (!s || s.length > 30) return null;
  const n = ORDER.findIndex((re) => re.test(s));
  if (n >= 0) return q.apps[n] ?? null;
  return findApp(s, q.apps, { os }).app ?? null;
}

/** {name, app | ask | browser | focus, verb, correction} when these words are only an app to open, show or make full screen, {dismiss} for "退下", else null. */
export function directTarget(text, list, memory, os) {
  if (isDismissal(text)) return { dismiss: true };
  const chosen = answerTo(text, memory.question, os);
  if (chosen) return { name: memory.question.said, app: chosen, verb: memory.question.verb, correction: false };
  const size = sizeRequest(text);
  if (size) return memory.changes.at(-1)?.kind === "bar" ? null : { focus: true, verb: "window", full: size.full }; // right after the command bar's size, it is the bar's again
  const asked = appRequest(text), r = asked?.only ? asked : fullRequest(text, os);
  if (!r?.only || !r.name || (saysWeb(text) && !/^(?:.*)浏览器|browser/i.test(r.name))) return null;
  // A correction is judged with the last pick ruled out; a copy of the memory keeps a refusal here without effect.
  const f = r.correction && memory.lastPick ? withoutLast(r.name, list, memory, os) : findApp(r.name, list, { os, memory });
  if (f.browser) return { ...r, browser: true };
  if (f.ask) return { ...r, ask: f.ask };
  if (!f.app || f.how === "close name") return null;
  // A misheard word must not open a terminal or a password manager; window shortcuts (e.g. fullscreen)
  // must never bypass high-risk consent or hard-block rules for any high-risk app (including Codex).
  if (!EXACT.has(f.how) && isKept(f.app)) return null;
  if (r.verb === "window" && isHighRiskApp(f.app)) return null;
  return { ...r, app: f.app };
}
function withoutLast(name, list, memory, os) {
  const last = memory.lastPick, again = findApp(name, list, { os, memory });
  if (!again.app || !sameApp(again.app, last.app) || (norm(name) !== norm(last.said) && EXACT.has(again.how) && again.how !== "heard before")) return again;
  return findApp(name, list.filter((a) => !sameApp(a, last.app)), { os });
}

/** Are these words only an app of this computer to open or show, or "退下"? Then they are for the agent: no judge is asked (intent-check.js). */
export function isDirect(runs, text, os = process.platform) {
  const list = runs.rt?.apps?.known;
  const t = list?.length ? directTarget(text, list, runs.appMemory, os) : null;
  return !!t && !t.focus; // "放大一点" may be said to a person
}

/** The run that does it, or null when the words need a planner. */
export function appRun(runs, instruction, { context, thread = "continue", speak = false, os = process.platform, deps } = {}) {
  const { apps } = runs.rt, memory = runs.appMemory, list = apps?.known;
  if (!list?.length || context?.point) return null;
  const target = directTarget(instruction, list, memory, os);
  if (!target || (target.app && !directMayOpen(target.app, context))) return null; // a spoken terminal or password manager: the planner says it is refused
  const prev = runs.active;
  if (prev && !prev.result) prev.stop();
  const run = new DirectRun({ id: randomUUID(), instruction, context, thread: runs.threads.pick(thread), rt: runs.rt, emit: (e) => runs.publish(e), target, memory, os, deps });
  Object.assign(run, { speak: !!speak, next: (text, context) => runs.start(text, { context, thread: "same", speak }) });
  runs.runs.set(run.id, run);
  runs.active = run;
  // After the HTTP reply, so the app that starts listening on the run id gets every event.
  run.closed = new Promise((r) => setTimeout(r, 0)).then(() => prev?.closed).catch(() => {}).then(() => run.start())
    .then(() => { try { run.thread.save?.(run.thread); } catch { /* best effort */ } run.release(); });
  return run;
}

export class DirectRun {
  constructor({ id, instruction, context, thread, rt, emit, target, memory, os, deps }) {
    Object.assign(this, { id, instruction, context, thread, threadId: thread.id, rt, target, memory, os, provider: undefined, direct: true, said: [instruction], ctl: new AbortController(), result: null });
    this.emit = (ev) => emit({ ...ev, run_id: id, t: Date.now() });
    this.aim = new Aim(this, { apps: rt.apps, memory, os, log: (s) => rt.log?.(s), ...deps });
  }

  status(state, message) { this.emit({ type: "status", state, ...(message && { message }) }); }

  async start() {
    const t0 = Date.now(), zh = zhOf(this.instruction), { target: g, aim } = this, t = this.thread;
    t.busy = true; t.lastActive = t0; t.activate?.();
    t.push({ role: "user", content: withContext(this.instruction, this.context) }, { kind: "instruction", run: this.id });
    const end = (ok, text, state) => this.finish(ok, text, Date.now() - t0, state);
    if (g.dismiss) return end(true, zh ? "好的。" : "OK.");
    try {
      const last = this.memory.lastPick, wrong = isCorrection(this.instruction);
      const [list, seen] = await Promise.all([this.rt.apps.list({ fresh: true }), (wrong || g.focus) && aim.look()]);
      aim.sees(seen);
      aim.list = list;
      if (g.correction && last) rejectLast(this.memory, last, g.name, list, this.os);
      const app = g.ask ? null : g.focus ? aim.focus : g.browser ? (await aim.find(g.name)).app : list.find((a) => a.id === g.app.id && a.name === g.app.name) ?? list.find((a) => sameApp(a, g.app)) ?? g.app;
      if (wrong) await aim.takeBack(mend(this.instruction), app);
      if (g.ask) {
        this.memory.ask(g.name, g.ask, g.verb);
        const names = g.ask.map((a) => a.name);
        return end(true, zh ? `你说的是${names.slice(0, -1).join("、")}还是${names.at(-1)}？` : `Do you mean ${names.slice(0, -1).join(", ")} or ${names.at(-1)}?`);
      }
      if (g.focus && !app) return end(false, zh ? "没看到要放大的窗口。" : "There is no window to make larger.");
      if (!app) return end(false, zh ? "没找到默认浏览器。" : "No default browser was found.");
      if (g.focus && isHighRiskApp(app)) return end(false, notFull(app, zh));
      if (this.context?.input) noteKept(t, app); // kept-apps.js: not read later in this thread
      const args = { app: app.id };
      this.status("acting", "activate_app");
      this.emit({ type: "tool", name: "activate_app", args, state: "started" });
      const s = await this.rt.run(() => aim.show(app, { signal: this.ctl.signal }), { reset: false, exclusive: true, label: `OpenSkydive show ${app.name} (foreground)` });
      this.emit({ type: "tool", name: "activate_app", state: s.ok ? "done" : "failed", ms: s.ms, note: s.ok ? `ok: ${app.name} is in front` : "error: another app is still in front" });
      this.rt.log?.(`aim: direct ${app.id} ${s.ok ? "in front" : `not in front (now ${s.now})`} ${Date.now() - t0} ms`);
      this.rt.usage?.action?.({ tool: "open_app", app: app.id, ok: s.ok, at: t0, ms: Date.now() - t0, client: "agent" });
      if (g.name) this.memory.picked(g.name, app);
      if (!s.ok) return end(false, notShown(app, zh));
      this.memory.learn(g.name, app); this.memory.worked(app); this.memory.left(app);
      if (g.verb === "window") return end(...await this.fill(app, zh, g));
      return end(true, zh ? `${s.launched ? "已打开" : "已切到"}${app.name}。` : `${app.name} is ${s.launched ? "open" : "in front"}.`);
    } catch (e) {
      if (this.ctl.signal.aborted) return end(false, zh ? "已停止。" : "Stopped.", "stopped");
      this.rt.log?.(`aim: direct failed: ${e.message}`);
      return end(false, zh ? `没有打开${g.app?.name ?? g.name}：${e.message}` : `${g.app?.name ?? g.name} was not opened: ${e.message}`);
    }
  }

  /** The app, in front now, fills the screen: [ok, the answer]. */
  async fill(app, zh, { focus, full } = {}) {
    this.emit({ type: "tool", name: "press_key", args: { app: app.id, key: this.os !== "win32" ? "ctrl+cmd+f" : isBrowser(app) ? "F11" : "win+up" }, state: "started" });
    const t0 = Date.now(), r = await this.aim.fillWindow(app, isBrowser(app));
    this.emit({ type: "tool", name: "press_key", state: r.ok ? "done" : "failed", ms: Date.now() - t0, note: r.ok ? `ok: ${app.name} is full screen` : "error: the window does not fill the screen" });
    this.memory.left(app);
    if (r.already && focus && !full && isBrowser(app)) { // full screen before these words: only the page can still grow
      await this.aim.press()(app.id, this.os === "win32" ? "ctrl+=" : "cmd+=");
      return [true, zh ? `${app.name}已经是全屏，我把网页放大了一级。` : `${app.name} is already full screen; I zoomed its page in one step.`];
    }
    return r.ok ? [true, zh ? `已把${app.name}全屏。` : `${app.name} is full screen.`] : [false, notFull(app, zh)];
  }

  finish(ok, text, ms, state = ok ? "done" : "error") {
    if (this.result) return this.result;
    const t = this.thread;
    if (t) { t.push({ role: "assistant", content: text }, { kind: "answer", run: this.id }); t.busy = false; t.lastActive = Date.now(); }
    this.result = { ok, text, state, turns: 0, tool_calls: this.target.dismiss ? 0 : 1, ms };
    this.emit({ type: "final", ok, text, turns: 0, tool_calls: this.target.dismiss ? 0 : 1, ms, thread_id: this.threadId });
    this.status(state);
    return this.result;
  }

  // Words said meanwhile: this ends at once, and they start a run of their own.
  steer(text, context) { this.ctl.abort(new Error("steered")); this.closed?.then(() => this.next?.(text, context)).catch((e) => this.rt.log?.(`aim: ${e.message}`)); }
  stop() { this.ctl.abort(new Error("stopped")); }
  release() { this.thread = null; }
}
