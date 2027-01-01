// Which app a request means, settled by the program for every run a user starts (RunManager.start). A planner made up
// ids (com.electron.orca), opened a made-up website after they failed, said "is now the front app" without looking,
// and took "放大一点" for the command bar. Now, for one run:
//   - it starts with the app the user's words mean, with its id, and what words that name no app are about;
//   - its calls are checked against the app list and those words (aim-rules.js);
//   - an app brought to the front is read back from the system, and a failure is an error;
//   - a correction first takes back the window changes the last request made (apps/undo.js).
// It also starts with what is on the screen (docs/screen-context.md): the running apps with their ids and the windows,
// and for a task the user speaks (stage.js spoken) one picture of the main screen, with another only when a different
// app is in front. They are one message of their own (kind "desk"), dropped when the run ends (projection.js dropDesk).
// Runs of other apps (tasks.js) and channel agents are built without this and stay in the background.
import { openApp } from "./tools.js";
import { isGenericBrowser, whichBrowser } from "./browser.js";
import { LEAVE_FULL, appRequest, isCorrection, mend, namedWindow, saysWeb, windowRequest, withoutBa, aboutSize, onlyAsksScreen } from "../apps/words.js";
import { byId, describeApp, findApp, norm, sameApp } from "../apps/resolve.js";
import { changeOf, leaveFull, maximizes, undoChanges } from "../apps/undo.js";
import { fillScreen, fullState, winMaximize } from "../apps/full.js";
import { soundsLike } from "../apps/phonetic.js";
import { systemHas } from "../apps/known.js";
import { showApp } from "../apps/show.js";
import { Desk, isOwn } from "../apps/desk.js";
import { macState } from "../apps/show-mac.js";
import { knownHighRisk } from "../executor/highrisk.js";
import { resizeBar } from "./bar.js";
import { dropDesk } from "./projection.js";
import { spoken } from "./stage.js";
import { boardWords } from "../point/board-words.js";
import { readBehind, refuse } from "./aim-rules.js";
import { notDone, notDoneClaim } from "./verify.js";

const FRONT = "front"; // the app the user has in front, as the planner may call it; which one it is stays here
const FRONT_ALIAS = /^(?:front|foreground|active|current)$/i;
const START_MS = 700; // the lines come with the request when they are ready by then
const PICTURE_MS = 1200; // the picture, from the same moment; later than that the request goes without it
const MAX_APPS = 16;
const ANSWER_NOW = "[The user only asks what is on the screen: this list and this picture are that. Answer from them now in one short sentence: the app in front and what it shows, then the other windows that can be seen. Leave out apps with no visible window and notices, unless asked. Call a tool only for a detail that cannot be read in them]";
export const PICTURE_NOTE = "[The picture is the user's main screen now, to tell what they have in front of them; black areas are password managers. Never take a click position from it: observe the app first]";
const AGAIN_MS = 5000; // the Start menu takes 2-3 s to read
const COLD_MS = 20_000; // cold Windows Start menu scan before the first apps.json cache exists
const FRONTS = new Set(["activate_app", "open_app", "quit_app", "press_key", "click", "draw"]);

const within = (p, ms, other = null) => { let t; return Promise.race([Promise.resolve(p).catch(() => other), new Promise((ok) => { t = setTimeout(ok, ms, other); })]).finally(() => clearTimeout(t)); };
// Password managers and terminals are opened by the system only: no accessibility call goes to them.
const keptOff = (a) => ["password", "terminal"].includes(knownHighRisk(a.id)?.kind ?? knownHighRisk(a.name)?.kind);
/** showApp with the rule above. */
export const showFront = (app, opts = {}) => showApp(app, { ...opts, ...(process.platform === "darwin" && keptOff(app) && !opts.deps && { deps: { open: openApp, state: macState, raise: macState } }) });

export class Aim {
  constructor(run, { apps, memory, os = process.platform, picture = null, desk = new Desk({ os, picture }), show = showFront, browser = () => whichBrowser("open_app"), has = systemHas, log = () => {}, resize = resizeBar, full = (a) => fullState(a, { os }), fill = fillScreen, maximize = winMaximize, back = {} }) {
    Object.assign(this, { run, apps, memory, os, desk, show, browser, has, log, resize, full, fill, maximize, back, list: [], front: null, request: null, said: "", notes: [], refused: new Set(), shown: null, missed: null, times: {}, spoken: spoken(run.context), shotFront: null, told: null, pending: null });
  }

  /** The lines before the user's first words. */
  async begin(text) {
    const t0 = Date.now(), [list, seen] = await Promise.all([within(this.apps.list({ fresh: true }), START_MS), this.look(!boardWords(text))]); // a board request brings its own look
    this.list = list ?? this.apps.known ?? [];
    this.sees(seen);
    await this.heed(text);
    this.times.start = Date.now() - t0;
    this.log(`aim: start ${this.times.start} ms, ${this.list.length} apps, screen ${seen ? `${seen.ms} ms, ${seen.front ?? "no app"} in front` : "late"}`);
    this.post(seen);
    return this.lines();
  }

  /** New words while the run works: read again, and the fresh lines go before them. */
  async steered(inbox) {
    if (!inbox.length) return;
    const [list, seen] = await Promise.all([within(this.apps.list({ fresh: true }), START_MS), this.lookAgain()]);
    if (list) this.list = list;
    this.sees(seen);
    await this.heed(this.run.said.at(-1));
    this.post(seen);
    const lines = this.lines();
    if (lines) inbox[0] = `${lines}\n${inbox[0]}`;
  }

  /** The screen: the list, and when `picture` holds for a spoken task, the picture too. */
  async look(picture = false) {
    const want = picture && this.spoken && !this.run.thread?.noPicture, t0 = Date.now();
    const seen = await within(this.desk.look({ picture: want }), START_MS);
    if (!seen?.picture) return seen;
    this.shotFront = seen.front ?? "";
    const p = await within(seen.picture, Math.max(1, PICTURE_MS - (Date.now() - t0)), { why: "it came too late" });
    this.log(`aim: picture of the main screen ${p.image ? `${p.ms} ms, ${Math.round(p.image.length / 1024)} KB${p.hidden ? ", password manager black" : ""}` : `not sent: ${p.why}`}`);
    return { ...seen, image: p.image ?? null };
  }
  /** Later in the run: another picture only when another app is in front than in the last one. */
  async lookAgain(now) {
    now ??= await within(this.desk.front(), START_MS);
    return this.look(!!now?.id && !isOwn(now.id) && now.id !== this.shotFront);
  }

  /** What the screen shows, as the newest message of the conversation; the one before it is dropped. */
  post(seen) {
    const t = this.run.thread, run = this.list.filter((a) => a.running && !a.agent);
    this.pending = null;
    if (seen?.front) this.told = seen.front;
    const text = [seen?.line, run.length && `[Running apps, with the id to use in tool calls: ${run.slice(0, MAX_APPS).map((a) => `${a.name} (${a.id})${a.hidden ? " hidden" : ""}`).join(", ")}${run.length > MAX_APPS ? `, and ${run.length - MAX_APPS} more` : ""}]`].filter(Boolean).join("\n");
    if (!t || !text) return;
    dropDesk(t);
    t.push({ role: "user", content: seen?.image ? [{ type: "text", text: `${text}\n${PICTURE_NOTE}${onlyAsksScreen(this.said) ? `\n${ANSWER_NOW}` : ""}` }, { type: "image_url", image_url: { url: `data:image/jpeg;base64,${seen.image.toString("base64")}` } }] : text }, { kind: "desk", run: this.run.id });
  }

  sees(seen) { if (seen?.front && !isOwn(seen.front)) this.front = seen.front; }
  entry(id) { return byId(id, this.list) ?? this.exact(id); }
  exact(name) { const k = norm(name); return k ? this.list.filter((a) => [a.name, ...(a.names ?? [])].some((n) => norm(n) === k)).sort((a, b) => b.running - a.running)[0] ?? null : null; }
  tell(app) { return { name: app.name, id: app.id }; }
  /** A call's app with "front" (or "foreground"/"active"/"current") as the real one. */
  real(app) { const target = this.front ?? this.focus?.id; return FRONT_ALIAS.test(String(app ?? "").trim()) && target ? target : app; }
  get focus() { return this.memory.focus(this.entry(this.front)); }

  /** What the words ask of an app; a correction rules the last pick out and takes its window changes back. */
  async heed(text) {
    const r = appRequest(text), wrong = isCorrection(text), last = this.memory.lastPick;
    Object.assign(this, { said: mend(text), notes: [], shown: null, missed: null, refused: new Set(), notFront: false });
    if (wrong && last && r?.name) rejectLast(this.memory, last, r.name, this.list, this.os);
    this.request = r?.name ? { ...r, ...(await this.find(r.name)) } : null;
    if (this.request?.none && !this.request.browser && r.only && !saysWeb(text)) Object.assign(this.request, await this.findNew(r.name));
    if (!this.request) this.request = await this.windowOf(text);
    if (wrong) this.notes.push(...await this.takeBack(this.said, this.request?.app));
  }

  /** "把佐卡全屏": the app, or the apps to ask about when these words name one this computer lacks. Null when they name none. */
  async windowOf(text) {
    const w = windowRequest(text), cut = withoutBa(w?.name);
    if (!w) return null;
    let f = await this.find(w.name);
    if (f.none && cut) { const g = await this.find(cut); if (!g.none || g.near?.length) { f = g; w.name = cut; } }
    return f.app ? { ...w, ...f } : namedWindow(text, this.os) ? { ...w, ...f, only: true } : null;
  }

  /** A correction: the window changes the last request made are undone. With "退出全屏" and none of ours, the app it was about leaves full screen. */
  async takeBack(text, meant) {
    const changes = this.memory.takeChanges(), notes = changes.length ? await this.undo(changes) : [];
    if (!LEAVE_FULL.test(text) || changes.some((c) => c.kind === "full")) return notes;
    const apps = [this.memory.lastApp, this.entry(this.front)].filter((a, i, l) => a && !sameApp(a, meant) && l.findIndex((b) => sameApp(a, b)) === i);
    return [...notes, ...await leaveFull(apps, { os: this.os, full: this.full, pressKey: this.press(), ...this.back }).catch(() => [])];
  }

  /** The app's window fills the screen, read back; a correction can take it back. */
  async fillWindow(app, browser) {
    const r = await this.fill(app, { os: this.os, browser, full: this.full, press: this.press() });
    if (r.ok && !r.already) this.memory.changed({ kind: "full", key: r.key, app, run: this.run.id });
    this.log(`aim: full screen ${app.id} ${r.ok ? (r.already ? "already" : "done") : "did not happen"}${r.set === undefined ? "" : ` (window: ${r.set})`}`);
    return r;
  }

  async find(name) {
    const f = findApp(name, this.list, { os: this.os, memory: this.memory });
    if (!f.browser) return f;
    const b = await within(this.browser(), START_MS * 2), app = b?.app ? this.entry(b.app) : null;
    return app ? { app, how: "the default browser" } : { none: true, near: [], browser: true };
  }

  /** A name the list lacks may be an app installed since it was read: one new read, before anyone is told it is not here. */
  async findNew(name) {
    const t0 = Date.now(), waitMs = this.apps.ready === false ? COLD_MS : AGAIN_MS;
    const list = await within(this.apps.again?.(), waitMs);
    if (list) this.list = list;
    const f = list && this.apps.ready !== false ? await this.find(name) : {};
    this.log(`aim: "not on the list" read again ${Date.now() - t0} ms, ${this.apps.ready === false ? "list not ready" : list ? (f.app ? "found" : "still not there") : "late"}`);
    if (this.apps.ready === false) return { none: undefined, near: undefined };
    return f.app || f.ask ? { none: undefined, near: undefined, ...f } : f;
  }

  press() { const { rt } = this.run; return (app, key) => rt.run(() => rt.engine.plan({ app, steps: [{ key }], state: "none" }), { app, label: `OpenSkydive undo ${app}` }); }

  undo(changes) {
    const { rt } = this.run;
    return undoChanges(changes, { os: this.os, resizeBar: this.resize, showApp: (a) => rt.run(() => this.show(a), { reset: false, exclusive: true, label: `OpenSkydive undo ${a.name}` }),
      pressKey: this.press(), ...this.back }).catch(() => []);
  }

  lines() {
    const out = [], { request: r } = this, focus = this.focus;
    if (r?.app) out.push(`[The user's "${r.name}" is ${describeApp(r.app)}: use this id]`);
    else if (r?.ask) out.push(`[The user's "${r.name}" may be ${r.ask.map(describeApp).join(" or ")}: ask one short question naming these, unless the rest of the request settles it]`);
    else if (r?.none && !saysWeb(this.said)) out.push(`[No app on this computer is called "${r.name}"${r.near?.length ? ` (closest: ${r.near.map((a) => a.name).join(", ")})` : ""}. If the user means an app, tell them it was not found${r.near?.length ? " and ask in the same short sentence whether they mean one of these" : ""}, and open nothing]`);
    if (focus && !r?.app && r?.verb !== "window") out.push(`[Words that name no app are about ${focus.name} (${focus.id}), ${sameApp(focus, this.memory.lastApp) ? "the app you last worked in" : "the app in front"}, not about the command bar${aboutSize(this.said) ? `: 放大, 全屏 or "bigger" is that app's window filling the screen (press_key ${this.os === "win32" ? "F11 in a browser, else win+up" : "ctrl+cmd+f"})` : ""}]`);
    if (this.notes.length) out.push(`[Taken back before you start, do not do it again: ${this.notes.join("; ")}. Now do only what the user says they meant]`);
    return out.join("\n");
  }

  /** The gate before each tool call: a refusal in words for the planner, or null. */
  async check(name, args) {
    // Check the same Windows image that openWeb will launch, including short planner names.
    if (this.os === "win32" && name === "open_app" && (args?.url || args?.search) && /^edge$/i.test(args.app?.trim?.()))
      args = { ...args, app: "msedge.exe" };
    const a = args?.app;
    if (a && !isGenericBrowser(a) && !this.entry(a)) {
      const cold = this.apps.ready === false, t0 = Date.now();
      const read = cold && this.apps.again ? this.apps.again() : this.apps.list({ fresh: true });
      this.list = (await within(read, cold ? COLD_MS : START_MS * 2)) ?? this.list; // cold: wait for initial scan; warm: running apps only
      if (cold) this.log(`aim: waited ${Date.now() - t0} ms for app list (${this.list.length} apps, ready=${this.apps.ready !== false})`);
    }
    return refuse(this, name, args, { known: async (id) => !!this.entry(id) || this.apps.ready === false || !!(await within(this.has(id, this.os), 3000, true)) });
  }

  /** Opens for exec(): an app asked to the front is read back from the system. */
  async open(id, { front = false, file, signal } = {}) {
    const app = this.entry(id), r = this.request;
    if (file || !app || !(front || (r?.only && r.app && sameApp(app, r.app)))) {
      const opened = await openApp(app?.open ?? id, { front, file });
      return opened ?? (this.os === "win32" && !front && !file && app?.open && app.open !== id ? app.open : undefined);
    }
    const s = await this.show(app, { signal });
    this.log(`aim: show ${app.id} ${s.ok ? "in front" : `not in front (now ${s.now})`} ${s.ms} ms${s.launched ? ", launched" : ""}`);
    if (!s.ok) { this.missed = { app, now: s.now }; throw new Error(`${app.name} did not come to the front; another app is still there. Do not say it is open or in front: tell the user it did not work, in the language of the user's sentence`); }
    this.shown = app; this.missed = null; this.front = app.id;
    if (r?.app && sameApp(app, r.app)) { this.memory.learn(r.name, app); this.memory.picked(r.name, app); }
    return undefined;
  }

  /** After a tool call: remember it, and look again when another app is in front now. */
  async after(name, args, ok, front) {
    const app = args?.app ? (isGenericBrowser(args.app) ? this.entry((await within(this.browser(), START_MS))?.app) : this.entry(args.app)) : null;
    if (ok) {
      const c = changeOf(name, args, app, this.os);
      if (c) this.memory.changed({ ...c, run: this.run.id });
      if (app && name !== "observe" && name !== "quit_app") this.memory.worked(app);
    }
    // The stage (stage.js) brings the app of any step to the front, so the front read before the step is old then.
    const now = FRONTS.has(name) || this.run.stage ? await within(this.desk.front(), START_MS) : await front;
    if (!now?.id || isOwn(now.id)) return;
    this.front = now.id;
    if (now.id === this.told) return;
    this.pending = await this.lookAgain(now); // told before the next request, after this turn's results
  }

  /** Before the answer: the app the user asked for, and nothing else, must be in front. Answers what to say when it is not. */
  async arrive(text) {
    const r = this.request, zh = /[\u3400-\u9fff]/.test(this.said);
    // "NOT DONE:" and no reason after it: the reason is known here.
    if (r?.none && !r.browser && notDoneClaim(text) === notDone("")) return notDone(zh ? `没有找到“${r.name}”。` : `"${r.name}" was not found.`, [this.said]);
    this.memory.left(this.entry(this.front));
    if (r?.verb === "window" && r.app && /全屏|full ?screen/i.test(this.said) && !LEAVE_FULL.test(this.said)) {
      const now = await Promise.resolve(this.full(r.app)).catch(() => null);
      return now?.fills === false ? notFull(r.app, zh) : null;
    }
    if (!r?.only || !r.app || saysWeb(this.said) || this.run.kept?.mayShow(r.app) === false) return null;
    if (!this.shown) {
      if (this.refused.size && this.run.stats?.tool_calls && !this.missed) this.log("aim: the planner never opened the app asked for");
      const { rt } = this.run;
      await rt.run(() => this.open(r.app.id, { front: true }), { reset: false, exclusive: true, label: `OpenSkydive show ${r.app.name} (foreground)` }).catch(() => null);
    }
    this.memory.left(this.entry(this.front));
    return this.shown ? null : ((this.notFront = true), notShown(r.app, zh)); // notFront: usage-log code not_front (run-code.js)
  }
}

export const notShown = (app, zh) => (zh ? `没能把${app.name}切到最前面。` : `${app.name} did not come to the front.`);

export const notFull = (app, zh) => (zh ? `没能把${app.name}全屏。` : `${app.name} did not go full screen.`);

/** The user corrects the last pick with `name`: the app picked then is not what those words mean. */
export function rejectLast(memory, last, name, list, os) {
  const again = findApp(name, list, { os, memory });
  // The same app named in full ("不对，是抖音全屏"): the app was right, something else was not.
  if (again.app && sameApp(again.app, last.app) && norm(name) !== norm(last.said) && ["id", "name", "alias"].includes(again.how)) return false;
  // "打开塔夫洛", "不对，是佐卡": another app was wanted, and 塔夫洛 still means what it did.
  if (norm(name) === norm(last.said) || soundsLike(name, last.said) >= 0.55) memory.reject(last.said, last.app);
  memory.reject(name, last.app);
  return true;
}

/** Puts Aim into a run. Nothing changes when the runtime has no app list (unit tests with fakes). */
export function aimRun(run, { apps, memory, ...deps }) {
  if (!apps || !memory) return null;
  const aim = new Aim(run, { apps, memory, log: (s) => run.rt.log?.(s), ...deps });
  const gate = run.gate, exec = run.exec.bind(run), plan = run.plan?.bind(run), steer = run.steer.bind(run), view = run.view.bind(run), finish = run.finish.bind(run);
  run.aim = aim;
  run.screen = () => aim.begin(run.instruction);
  run.steer = (text, context, ...rest) => { if (spoken(context)) aim.spoken = true; return steer(text, context, ...rest); };
  run.view = () => { if (aim.pending) aim.post(aim.pending); return view(); };
  run.finish = (...a) => { if (run.thread) dropDesk(run.thread); return finish(...a); };
  const real = (args) => (args?.app && FRONT_ALIAS.test(String(args.app).trim()) ? { ...args, app: aim.real(args.app) } : args);
  run.gate = async (name, args, signal) => (gate ? await gate(name, real(args), signal) : null) || aim.check(name, real(args));
  run.behind = (name, args) => readBehind(aim, name, real(args));
  // win+up and win+down from the planner: the window itself is asked, since no helper key can (apps/full.js).
  run.plan = async (p, ...rest) => {
    const on = aim.os === "win32" && p.steps?.length === 1 ? maximizes(p.steps[0].key) : null, app = on === null ? null : aim.entry(p.app);
    if (!app || keptOff(app)) return plan(p, ...rest);
    const ok = await aim.maximize(app, on), error = `the window of ${app.name} did not ${on ? "fill the screen" : "go back to its size"}`;
    return ok ? { app: p.app, text: `ok: the window of ${app.name} ${on ? "fills the screen" : "has its earlier size"}` } : { app: p.app, text: `failed: ${error}`, failed: { error } };
  };
  run.exec = async (call, signal, slot, skipState) => {
    const front = within(aim.desk.front(), START_MS);
    let args = {}, to = call;
    try {
      const said = JSON.parse(call.function.arguments || "{}");
      args = real(said);
      if (args !== said) to = { ...call, function: { ...call.function, arguments: JSON.stringify(args) } };
    } catch { /* exec says so */ }
    const out = await exec(to, signal, slot, skipState);
    const ok = !/^(?:error|failed|cancelled)/.test(out.text);
    if (!signal.aborted) await aim.after(call.function.name, args, ok, front).catch((e) => aim.log(`aim: after ${call.function.name}: ${e.message}`));
    return out;
  };
  return aim;
}
