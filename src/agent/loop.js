// One agent run: plan with a streaming brain, execute each tool call as soon as it is complete,
// feed results back, repeat until the model answers without a tool call. Interrupts:
//   steer(text)  aborts the model stream and the running step, then replans with the new message
//   stop()       aborts and ends the run
// A run works on a thread (thread.js): its messages join the thread's append-only log, and each
// request is a projection of that log (projection.js). Every action goes through Runtime.run,
// so runs and MCP clients share its per-app lanes (lanes.js): the tool calls of one turn on
// different apps run at the same time, those on one app in order, and the turn ends with one
// reset per app it touched.
import { resizeBar, wantsResize } from "./bar.js";
import { placeBar } from "./barplace.js";
import { changeSettings, wantsAppSettings } from "./appsettings.js"; import { SELF_GUARDS } from "./decidermode.js";
import { hasShortcutArgs, wantsShortcutChange } from "./shortcuts.js";
import { PermissionError } from "./permgate.js";
import { lookupProductDocs } from "./product-docs.js";
import { boardFirst, forwardPoints, pointedContext } from "../point/agent-tool.js"; import { drawHeld, guardMarks, noteWindow, runMark } from "../point/mark-run.js";
import { nativeContext, runNativeTool } from "./native-tools/index.js";
import { SYSTEM_PROMPT, laneApp, notOpened, toPlan, browserPlan, openApp, openWeb, openSettings, toolsFor, wantsDraw, wantsFront, wantsQuit, wantsSettings } from "./tools.js";
import { resolveStep } from "../step.js";
import { stepNote } from "../action-result.js";
import { DEFAULT_CONTEXT_TOKENS } from "../config.js";
import { RealtimeBrain } from "./realtime.js";
import { videoFor } from "./video.js"; import { CLOCK_TYPED, typesClock, withoutClock } from "./frame-clock.js";
import { Thread, withContext, ASK_LEAD } from "./thread.js"; import { ASK_NUDGE } from "./clarify.js";
import { limitsFor, shrinkOn413 } from "./projection.js";
import { Shots, quotesPixels } from "./shots.js";
import { Verifier, highRiskStop, judgeOf, notDoneClaim, unfinished, withBrowserNotice } from "./verify.js";
import { withConsentScope } from "../consent/gate.js";
import { record } from "./record.js";
import { Budget, pauseRun } from "./budget.js"; import { settleAnswer, steeredOut } from "./settle.js"; import { doubted } from "./doubt.js";
import { observeApp } from "../screentext.js";
import { laneOf, Runtime } from "../tools.js"; import { DESKTOP, holdFor } from "./claims.js";
import { inlineMath } from "../point/mathtext.js";
import { canvasNote } from "../canvas.js"; import { answerTail, goOn } from "./cutoff.js"; import { settleCalcAnswer } from "./calc.js";
import { runBilling, retryStatus } from "./receipts.js"; import { creditCap } from "./credit-cap.js";
import { showOpened } from "./front.js"; import { asRun, paymentStop, declinedNote } from "../consent/index.js"; import { closeEarly, installSpeedups } from "./closing.js"; import { REPEAT_NOTE } from "./repeat.js"; import { bindScope } from "../executor/native/bind.js"; import { failureLine } from "./faildiag.js";

// The built-in agent is one owner of the element indices it reads (tools.js Runtime.run).
const KEEP = { reset: false }, OWNER = "openskydive:agent", STOPPED = "(Stopped by the user before finishing.)";
// Tools the user must have asked for in words: [asked(messages), the refusal otherwise].
const GUARDS = {
  activate_app: [wantsFront, "the user did not ask to bring an app to the front; operate it in the background"],
  open_settings: [wantsSettings, "the user did not ask for settings"],
  quit_app: [wantsQuit, "the user did not ask to close or quit an app"],
  resize_bar: [wantsResize, "the user did not ask to resize the command bar"],
  change_settings: [wantsAppSettings, "the user did not ask to change OpenSkydive's settings"], ...SELF_GUARDS,
};

// A call a steer cut off is not a stop: a request the new message only adds to keeps it (a time question once cut "+100").
const CANCELLED = "cancelled before it ran: a new user message arrived. If that message adds a request rather than replacing or correcting this one, do this step again.";

export class AgentRun {
  // canDraw: the planner may get the draw tool; drawing: the thread was already about a picture.
  constructor({ id, instruction, brain, rt, emit, maxTurns = 12, system = SYSTEM_PROMPT, thread, limits, context, canDraw = false, drawing = false, agent = "OpenSkydive", only = null, gate = null, verify = true, screen = null, judge = false, preflight = null, fallback = null, creditCap, shortcutOnly = false, missingPermissions = null }) {
    // fallback: moves the run to the cloud model when the picked planner fails (fallback.js).
    Object.assign(this, { id, instruction, brain, rt, maxTurns, system, context, canDraw, drawing, agent, only, gate, screen, judge, preflight, fallback, creditCap, shortcutOnly, missingPermissions }); if (brain) brain.task = id; // hosted calls name their task (refund.js)
    this.thread = thread ?? new Thread();
    this.threadId = this.thread.id;
    this.limits = limits ?? limitsFor(DEFAULT_CONTEXT_TOKENS);
    // A realtime session is stateful and indexes what it was sent: it gets the raw messages of
    // this run (append-only), with the thread's observations in its system prompt.
    this.stateful = brain instanceof RealtimeBrain || brain?.stateful === true;
    this.emit = (e) => emit({ ...e, run_id: id, t: Date.now() });
    this.said = [instruction]; // the user's own words in this run (no context lines)
    this.inbox = [];
    this.stopped = false;
    this.ctl = null;
    this.seen = new Map(); // app -> last AX state shown to the model
    this.latest = new Map(); // app -> newest AX state read, for naming element targets
    this.stats = { turns: 0, tool_calls: 0, model_ms: 0, started: Date.now() };
    this.appsUsed = new Set(); // apps it acted on, for the usage log
    this.onceAllowed = new Set(); // consentable high-risk apps allowed once for this run
    this.shots = new Shots({ norm: brain.convention === "norm1000yx" }); // screenshots as the model sees them, and its pixels mapped back (shots.js)
    // No answer before a look at what changed; a live planner also not before acting in the app it opened (verify.js).
    this.repeat = this.thread.asked.repeats(instruction); this.verifier = new Verifier({ enabled: verify, actFirst: this.stateful, said: () => this.said, repeat: this.repeat, early: context?.early, folder: this.rt instanceof Runtime }); // folder: folder-check.js, on the real computer only; early: early-check.js; repeat: the newest earlier run with these words, if it finished and made content (repeat.js)
  }

  // Start once `after` (the previous run on this thread) has settled: the log is touched by one
  // run at a time.
  start(after) {
    const resume = (e) => (steeredOut(this, e) ? this.turns().catch(resume) : Promise.reject(e)); // a steer is never the run's error
    this.done = (async () => { if (after) await after.catch(() => {}); return this.loop(); })().catch(resume)
      // A Stop aborts what is in flight (the answer's check too): stopped, not an error. A live session refused for its plan (realtime.js closeError) ends like any task without a plan.
      .catch((e) => { if (this.stopped) return this.finish(false, "Stopped.", "stopped"); if (e.code === "no_plan" || e.code === "free_used") this.code = e.code; return this.finish(false, e.code === "free_used" ? e.message : `Error: ${e.message}`, "error", e.message); })
      .then(async (r) => { await this.settled; return r; }); // the final event, with the server's receipts, is out
    return this.done;
  }

  // `queue`: a spoken sentence that only adds to the task (steer.js) waits for the next turn instead of aborting this one.
  steer(text, context, queue = false) {
    this.said.push(text); this.partial = ""; this.context = pointedContext(this.context, context); this.rt?.consent?.edit?.(this.id, text); // a take may bring point shots (mark_screen); words added while its payment is asked change the order (gate.js edit)
    this.inbox.push(withContext(text, context)); this.verifier.steered(); this.emit({ type: "instruction", n: this.said.length, text: String(text).slice(0, 200) });
    if (!queue) { this.emit({ type: "status", state: "planning", message: "steered" }); if (!this.reviewing) this.ctl?.abort(new Error("steered")); } // a queued addition never aborts its step; an answer under check keeps its verdict (settle.js)
  }

  stop() { this.stopped = true; this.ctl?.abort(new Error("stopped")); }
  status(state, message) { this.emit({ type: "status", state, ...(message && { message }) }); }

  finish(ok, text, state = ok ? "done" : "error", message) {
    if (this.result) return this.result;
    if (this.video) { this.stats.video_frames = this.video.sent; this.video.stop().catch(() => {}); }
    this.brain.close?.(); // a realtime brain holds a session per run
    const t = this.thread; const lead = typeof this.lead === "function" ? this.lead() : this.lead; text = (lead ? `${lead}\n` : "") + withBrowserNotice(text, this.said); // lead: the MCP agent was away and this planner stood in (decidermode.js mcpLead); the one-time "browser control can be turned off" sentence; the card shows inlineMath(text), "$(1, 2)$" as "(1, 2)"
    if (this.runStart !== undefined) t.push({ role: "assistant", content: state === "stopped" ? STOPPED : answerTail(this, text) }, { kind: "answer", run: this.id });
    t.busy = false; t.asked.add(this.instruction, { ok: ok && state !== "stopped", made: this.verifier.made }); // a retry after a failed or stopped run is no repeat
    t.lastActive = Date.now();
    const ms = Date.now() - this.stats.started;
    // Token use of the run's model calls (planner, wrap-up, judge): a chat brain's counts its requests, a realtime one its turns.
    const u = this.brain?.usage;
    const usage = u?.turns || u?.requests ? { ...u } : null;
    this.result = { ok, text: inlineMath(text), state, ...(this.code && { code: this.code }), ...this.stats, ms, ...(usage && { usage }) };
    this.endMessage = message; // classified into an error code by the usage log, never sent
    const final = { type: "final", ok, text: this.result.text, ...(this.code && { code: this.code }), ...(this.browserOff && { browser_off: this.browserOff }), ...this.fallback?.final(), turns: this.stats.turns, tool_calls: this.stats.tool_calls, ms, thread_id: t.id, ...(this.video && { video_frames: this.video.sent, video_streamed: this.video.streamed }), ...(usage && { usage }) };
    // A run that had trouble says what its failed calls cost, from the server's receipts (receipts.js).
    this.settled = runBilling(this, ok || state === "stopped", { refund: !String(message ?? "").startsWith("paused") }).catch(() => null).then((billing) => { this.emit({ ...final, ...(billing && { billing }) }); this.status(state, message); });
    return this.result;
  }

  // Drop what a finished run no longer needs; its messages live on in the thread.
  release() { this.seen.clear(); this.latest.clear(); this.inbox = []; this.thread = null; }

  // The request for this turn.
  view() {
    const t = this.thread;
    if (this.stateful) return [{ role: "system", content: this.system + t.memoryBlock() }, ...t.log.slice(this.runStart)];
    t.prune(this.system, this.limits);
    return t.project(this.system);
  }

  async loop() {
    const t = this.thread;
    t.busy = true;
    t.lastActive = Date.now();
    t.activate();
    this.runStart = t.log.length;
    if (this.preflight) {
      const c = await this.preflight().catch((e) => ({ ok: false, code: "not_ready", message: e.message }));
      if (c?.ok === false) { this.code = c.code ?? "not_ready"; return this.finish(false, c.message || "OpenSkydive is not ready yet.", "error", c.message); }
    }
    this.video = videoFor(this.brain, this.rt); installSpeedups(this); // live frames of the app being worked on (video.js); switched-on speedups (closing.js)
    const seen = this.screen ? await this.screen().catch(() => "") : "";
    const said = withContext(this.instruction, this.context), askFirst = said.includes(ASK_LEAD); t.push({ role: "user", content: (seen ? `${seen}\n` : "") + (this.repeat ? `${REPEAT_NOTE}\n` : "") + said }, { kind: "instruction", run: this.id }); guardMarks(this); await boardFirst(this); // a board request starts with a look of the screen (point/board-run.js)
    this.status("planning"); this.askFirst = askFirst; this.budget = new Budget(this.maxTurns);
    return this.turns();
  }

  async turns() {
    const t = this.thread, budget = this.budget;
    for (let turn = (this.turnNo ?? 0) + 1; ; turn++) {
      this.turnNo = turn;
      if (this.stopped) return this.finish(false, "Stopped.", "stopped");
      const capped = turn > 1 && await creditCap(this); if (capped) return capped; // hosted credits per task (credit-cap.js)
      if (this.inbox.length) { budget.reset(); this.askFirst = false; await this.aim?.steered(this.inbox); } // aim.js: the screen and the app the new words mean; new words answer a pending question
      while (this.inbox.length) t.push({ role: "user", content: this.inbox.shift() }, { kind: "steer", run: this.id });
      if (budget.stalled() || !budget.take()) {
        const end = await pauseRun(this, budget);
        if (end) return end;
        continue; // steered while wrapping up: the steer starts a fresh budget
      }
      this.ctl = new AbortController(); const signal = this.ctl.signal;
      if (this.stopped) return this.finish(false, "Stopped.", "stopped"); // a Stop during the awaits above (creditCap reads receipts) aborted the last turn's spent controller
      if (turn > 1) this.status("planning", `turn ${turn}`);
      const execs = [];
      // Calls on one app run in order (a steer cancels the ones still waiting); calls on different
      // apps overlap. A call outside the app lanes (open_app) waits for all before it, and all after wait for it.
      let barrier = Promise.resolve();
      const onApp = new Map(), seqFor = new Map(); // app -> last call & latest sequence number this turn
      let r = null, err = null, thinking = false;
      try {
        await this.video?.flush();
        r = await this.brain.turn({
          messages: this.view(), tools: this.tools(), toolChoice: this.askFirst ? "none" : undefined, signal,
          onThought: () => { if (!thinking) { thinking = true; this.status("thinking"); } },
          onText: (delta) => this.emit({ type: "text", delta }),
          onRetry: (r) => this.status(...retryStatus(r)),
          onToolCall: (call) => {
            const app = laneApp(call)?.toLowerCase();
            const after = app ? Promise.all([barrier, onApp.get(app)]) : Promise.all(execs);
            const slot = execs.length, seq = app ? (seqFor.get(app) ?? 0) + 1 : 0; if (app) seqFor.set(app, seq);
            const skipState = app ? () => (seqFor.get(app) ?? 0) > seq : null;
            const p = after.then(() => withConsentScope({ run: this.id, signal, said: this.said, once: this.onceAllowed }, () => this.exec(call, signal, slot, skipState)));
            execs.push(p);
            if (app) onApp.set(app, p);
            else barrier = p;
          },
        });
      } catch (e) { err = e; }
      const results = await Promise.all(execs);
      // One reset per app the turn touched, each in its lane (a runtime without lanes resets once).
      if (results.length) await (this.rt.endTurn ? this.rt.endTurn(results.map((x) => x.app)) : this.rt.run(async () => {}));
      this.stats.turns++; this.stats.tool_calls += results.length;
      if (r) { this.stats.model_ms += r.ms; r.text = withoutClock(this, r.text); }
      this.emit({ type: "turn", n: turn, ms: r?.ms ?? null, first_token_ms: r?.firstTokenMs ?? null, sent_ms: r?.sentMs ?? null, bytes: r?.usage?.bytes ?? null, input: r?.usage?.input ?? null, tool_calls: results.map((x) => x.call.function.name), interrupted: signal.aborted });
      if (results.length) record(t, r?.text ?? "", results, this.seen, this.id);
      if (err && !signal.aborted) { if (shrinkOn413(err, t, this.rt.log) || this.fallback?.take(err, this)) continue; throw err; }
      if (signal.aborted || (this.inbox.length && !results.length) || goOn(this, t, r, results)) continue; // an answer cut off goes on (#135); a steer queued before the answer is taken up
      budget.settle(results); this.verifier.note(results);
      const unpaid = paymentStop(results); if (unpaid) { this.code = "payment"; return this.finish(false, unpaid, "error", declinedNote(results)); } const risky = highRiskStop(results, this.said); if (risky) { this.browserOff = results.find((x) => x.failed?.highRisk?.browser)?.failed.highRisk.browser; return this.finish(false, risky, "error", "high-risk app"); } // never driven: say why; a browser left off names itself for its switch (#65)
      const closed = await closeEarly(this, results); if (closed) return closed; // after every stop check: a verified last step ends the run without a closing call
      const held = !results.length && !r.text ? await drawHeld(this) : null; // a drawing sent back and never sent again (mark-run.js)
      if (!results.length && !r.text && (held || !this.nudged)) { // an empty reply is neither an action nor an answer: ask once more
        this.nudged = true;
        t.push({ role: "user", content: held ?? (this.askFirst ? ASK_NUDGE : "You replied with nothing. Call the next tool, or answer if the task is done.") }, { kind: "nudge", run: this.id });
        continue;
      }
      if (this.askFirst && !results.length && r.text) return this.finish(true, r.text); /* the question is the answer: no review, no tool (clarify.js) */ this.reviewing = !results.length && !!r.text;
      const back = this.reviewing ? await this.verifier.review(this.tools(), judgeOf(this, signal), r.text, this.video?.seenAt).catch((e) => { if (signal.aborted) return { steered: true }; throw e; }) : null;
      this.reviewing = false; const own = !results.length ? notDoneClaim(r.text, [this.instruction]) ?? unfinished(r.text, [this.instruction], this.verifier.acted) : null;
      const doubt = own && !back ? doubted(this) : null; if (doubt) { t.push({ role: "user", content: doubt }, { kind: "verify", run: this.id }); this.status("planning", "verifying"); continue; } if (back?.steered || settleAnswer(this, back, r.text, !!own)) continue; // new words: never an end branch below
      if (back?.push) { t.push({ role: "user", content: back.push }, { kind: "verify", run: this.id }); this.status("planning", "verifying"); continue; }
      if (back?.end) return this.finish(false, back.end, "error", "not verified");
      if (!results.length) {
        if (r.text) await showOpened(this);
        const miss = (r.text && await this.aim?.arrive(r.text)) || own;
        if (settleAnswer(this, null, r.text, !!miss)) continue;
        const calc = miss ? null : settleCalcAnswer(this, r.text);
        if (calc?.speak) this.onFixVoice?.(calc.text);
        if (calc) return this.finish(calc.ok, calc.text, calc.ok ? "done" : "error", calc.error);
        return miss ? this.finish(false, miss, "error", "said not done") : this.finish(!!r.text, r.text || "The model gave no answer.");
      } // #59; a "NOT DONE:" answer ends unfinished
    }
  }

  saidMessages() { return this.said.map((content) => ({ role: "user", content })); }

  tools() {
    const all = toolsFor(this.saidMessages(), { canDraw: this.canDraw, drawing: this.drawing, canQuit: !!this.rt.engine?.x?.canQuit, shots: !!this.context?.point?.batch || !!this.context?.marked, screenDraw: !!this.context?.screenDraw });
    return this.shots.tools(this.only ? all.filter((t) => this.only.has(t.function.name)) : all);
  }

  // Run one tool call; never throws (errors go back to the model as the tool result).
  async exec(call, signal, slot = 0, skipState = null) {
    const name = call.function.name;
    if (signal.aborted) return { call, text: CANCELLED };
    let args;
    try { args = this.shots.toFrame(name, JSON.parse(call.function.arguments || "{}")); } catch { return { call, text: "error: arguments are not valid JSON" }; }
    const guard = GUARDS[name];
    if (this.shortcutOnly && !(name === "change_settings" && hasShortcutArgs(args))) {
      const err = new PermissionError(this.missingPermissions ?? ["screen-recording"]);
      this.code = "permission";
      return { call, text: `error: ${err.message}` };
    }
    const shortcutBlocked = name === "change_settings" && hasShortcutArgs(args) && !wantsShortcutChange(this.saidMessages());
    const p = shortcutBlocked ? { error: "shortcuts can only be changed when the user directly asks to change them" }
      : guard && !guard[0](this.saidMessages(), args) ? { error: guard[1] } : typesClock(this, name, args) ? { error: CLOCK_TYPED } : await browserPlan(name, args, toPlan);
    const denied = p.error || !this.gate ? null : await this.gate(name, args, signal);
    if (signal.aborted) return { call, text: CANCELLED };
    this.emit({ type: "tool", name, args, state: "started" });
    this.status("acting", name);
    const t0 = Date.now();
    let out;
    try {
      if (p.error || denied) out = { text: `error: ${p.error || denied}` };
      else if (p.web) out = { app: p.open, text: await this.rt.run(() => openWeb(p.open, p.web, { x: this.rt.engine?.x }), { ...KEEP, exclusive: true, label: `OpenSkydive open_app ${p.open} ${p.web.url} (foreground)` }) }; // weblink.js
      else if (p.open) {
        // The front is one for the whole host: bringing an app up waits for any drawing and runs alone.
        const opened = await this.rt.run(() => (this.aim ? this.aim.open(p.open, { front: p.front, file: p.file, signal }) : openApp(p.open, { front: p.front, file: p.file })), { ...KEEP, ...(p.front ? { exclusive: true } : { app: p.open }), label: `OpenSkydive ${name} ${p.open}` });
        // Opened by name after its bundle id was unknown (darwin.js openApp): say which name to use.
        const as = typeof opened === "string" && opened !== p.open ? `${opened} (no installed app has the id ${p.open}; call it "${opened}" from now on)` : p.open;
        const appName = typeof opened === "string" ? opened : p.open;
        if (p.file || p.front) this.rt.engine?.x?.unbind?.(appName, `agent:${this.id}`); // the window it opened or raised is the one to bind (win32.js openApp)
        if (p.file) await new Promise((r) => setTimeout(r, 300));
        const read = await bindScope.run(`agent:${this.id}`, async () => this.rt.engine?.x?.ax?.(appName)).catch((e) => ({ missing: notOpened(appName, e) })), state = typeof read === "string" ? read : null; // #21
        out = read?.missing ? { text: read.missing } : { ...(state && { app: appName, state }), text: p.file ? `ok: opened ${p.file} in ${as} (in the background)` : (p.front ? `ok: ${as} is now the front app` : `ok: ${as} is running in the background`) };
      }
      else if (p.settings) { await this.rt.run(() => openSettings(), { ...KEEP, exclusive: true, label: "OpenSkydive open_settings" }); out = { text: "ok: OpenSkydive Settings is open in front of the user" }; }
      else if (p.bar || p.place) out = { text: p.bar ? await resizeBar(p.bar) : await placeBar(p.place) };
      else if (p.appSettings) out = { text: await changeSettings(p.appSettings, undefined, { said: this.said }) };
      else if (p.productDocs) out = { text: lookupProductDocs(p.productDocs) };
      else if (p.forward || p.mark) out = p.mark ? await holdFor(this, DESKTOP, null, signal).then(() => runMark(this, p.mark)) : { text: await forwardPoints(this.rt.points, p.forward) };
      else if (p.native) out = await asRun(this, signal, () => runNativeTool(p.native.name, p.native.args, nativeContext(this, signal)));
      else if (p.observe) out = await holdFor(this, p.observe.app, null, signal).then(() => this.rt.run(() => this.observe(p.observe), { ...KEEP, app: p.observe.app, owner: OWNER, scope: `agent:${this.id}`, label: `OpenSkydive observe ${p.observe.app}` }));
      else out = await holdFor(this, p.plan.app, p.plan, signal).then(() => this.rt.run(() => this.plan(p.plan, signal, slot, skipState), { ...KEEP, ...laneOf("act", p.plan), owner: OWNER, scope: `agent:${this.id}`, label: `OpenSkydive ${name} ${p.plan.app}` }));
    } catch (e) {
      out = { text: `error: ${e.message}`, ...(e.payment && { failed: { payment: e.payment } }) };
    }
    if (out.state) this.latest.set(out.app, out.state);
    const ok = !out.text.startsWith("error") && !out.text.startsWith("failed");
    if (ok && out.app) this.video?.watch(out.app);
    const tool = p.observe ? "observe" : p.open ? "open_app" : p.plan ? "act" : null;
    if (tool) {
      const app = p.observe?.app ?? p.plan?.app ?? p.open;
      this.appsUsed.add(app); if (!ok) this.rt.log?.(failureLine(tool, app, out.text)); // local log only, no user content (faildiag.js)
      this.rt.usage?.action({ tool, app, steps: p.plan?.steps, ok, failed: out.failed, error: ok ? null : out.text, at: t0, ms: Date.now() - t0, client: "agent" });
    }
    this.emit({ type: "tool", name, state: ok ? "done" : "failed", ms: Date.now() - t0, note: out.text.slice(0, 300), ...(out.timing && { timing: out.timing }) });
    return { call, ...out };
  }

  async observe({ app, screenshot, window }) {
    const drawMode = this.canDraw && (this.drawing || wantsDraw(this.saidMessages()));
    const { text, png, timing } = await observeApp(this.rt.engine.x, { app, screenshot, ...(window && { window }), ...(screenshot && !drawMode && { max_width: this.shots.maxWidth, format: "jpeg" }) }), f0 = Date.now();
    const image = await this.shots.fit(app, png, { keepSize: quotesPixels(text) }); timing.fit_ms = Date.now() - f0; if (!window) await noteWindow(this, app, image, text); // mark_screen reads its coordinates (point/mark-run.js)
    const canvas = png && drawMode ? canvasNote(png, this.shots.scaleOf(app)) : "";
    return { app, text: `ok: state of ${app} follows`, state: canvas ? `${text}\n\n${canvas}` : text, image, timing };
  }

  async plan(plan, signal, slot = 0, skipState = null) {
    const res = await asRun(this, signal, () => this.rt.engine.plan(plan, { signal, onStep: (s) => this.onStep(s, slot), ...(skipState && { skipState }) }));
    const notes = res.events.map(stepNote).join("; "), text = res.ok ? `ok: ${notes} (${res.total_ms} ms)` : `failed: ${res.failed.error}`;
    const f0 = Date.now(), image = await this.shots.fit(plan.app, res.image); if (image) await noteWindow(this, plan.app, image, res.state); // timing: where the act spent its time (bench/speed)
    return { app: plan.app, text, state: res.state, image, failed: res.failed, timing: { ...res.timing, fit_ms: Date.now() - f0, steps: res.events.map((e) => [/(\w+)/.exec(e.step)?.[1] ?? "?", e.ms]) } };
  }

  // HUD step event: target in global screen points, the planner's agent name; calls of one turn may overlap, and a task beside another
  async onStep(step, slot = 0) { // (sched.js taskNo) is numbered, so each gets its own cursor.
    const ev = await resolveStep(this.rt.engine.x, this.latest.get(step.app), step), n = this.taskNo ? ` ${this.taskNo}` : "";
    this.emit({ ...ev, agent: slot ? `${this.agent}${n} ${slot + 1}` : `${this.agent}${n}`, agent_id: `planner:${this.agent}${n ? `@${this.taskNo}` : ""}${slot ? `#${slot + 1}` : ""}` });
  }
}
