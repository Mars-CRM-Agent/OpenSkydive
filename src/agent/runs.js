// Agent runs for the HUD: one active run at a time (one UI), an event log that late SSE
// subscribers can replay (Last-Event-ID), brain selection per run, and the thread the runs
// continue (thread.js), with its observational memory (observer.js). When an MCP agent is attached
// over the channel (channel.js), runs are delegated to it: its model decides, this service executes.
import { randomUUID } from "node:crypto";
import { AgentRun } from "./loop.js";
import { ChatBrain } from "./chat.js";
import { RealtimeBrain, liveUsage } from "./realtime.js"; import { LiveWords } from "./live-words.js"; import { isLate } from "./live-late.js";
import { DoubaoBrain } from "./doubao.js";
import { agentSettings, plannerConfig, systemPrompt, AgentMemory, saveAgentSettings } from "./settings.js";
import { Threads } from "./thread.js";
import { limitsFor } from "./projection.js";
import { scheduleObservation } from "./observer.js";
import { contextTokens } from "../config.js";
import { Channel } from "./channel.js";
import { wantsDraw, drawNote, osWords, boardWords, drawTarget, screenDrawNote, wantsMark } from "./tools.js";
import { taskNotes } from "./notes.js";
import { isLocal } from "../status.js";
import { isCloud } from "../account/index.js";
import { agentName } from "../step.js";
import { HeldTake } from "./intent.js";
import { checkIntent } from "./intent-check.js";
import { warmGate } from "./live-gate.js";
import { GateAhead } from "./gate-ahead.js";
import { Resident } from "./resident.js";
import { drawSettings } from "./reasoning.js";
import { deciderInfo, setDecider } from "./decider.js";
import { CloudFallback } from "./fallback.js";
import { switchRun, clearRun, parseSwitch } from "./switch.js"; import { installDeciderHooks, mcpLead, afterDeciderPick } from "./decider-hooks.js";
import { Tasks } from "./tasks.js";
import { Reach } from "./reach.js";
import { EarlyActions } from "./early.js"; import { directConfig } from "./voice-direct.js";
import { preflightFor } from "./preflight.js";
import { plannerName, needsSignIn, HOSTED_DEFAULT_MODEL } from "./planner-pick.js";
import { wordsLang } from "./narrate.js";
import { VoiceOut } from "./voiceout.js"; import { claimCheck } from "./voicegate.js";
import { SpokenLines } from "./tts.js"; import { mergeStepsOn, skipClosingOn } from "./closing.js";
import { refreshCatalog } from "./voiceconf.js"; import { typedStart } from "./typed-show.js";
import { steerRun, voiceStart } from "./steer.js"; import { keptStart } from "./kept-apps.js";
import { changeJudge } from "../consent/change/index.js"; import { runFlags } from "../telemetry/run-code.js";
import { appRun } from "./direct.js"; import { mathRun } from "./math-direct.js"; import { aimRun } from "./aim.js"; import { planAhead } from "./split-ahead.js"; import { closeJudgedOn } from "./close-judged.js"; import { AppMemory } from "../apps/memory.js";

const KEEP_EVENTS = 2000;
const KEEP_RUNS = 50;
const MODES = ["continue", "new", "same"];

export class RunManager {
  // `brains` (tests): { planner(provider) -> brain, memory() -> brain } in place of real ones.
  constructor(rt, brains = {}) {
    this.rt = rt;
    this.brains = brains;
    this.events = [];
    this.seq = 0;
    this.subs = new Set();
    this.runs = new Map();
    this.active = null;
    this.memory = new AgentMemory(rt.cfg.logDir);
    this.threads = new Threads(this.memory);
    this.channel = new Channel(rt, this);
    this.heldTake = new HeldTake(); // a voice take left out, which the next one may continue (intent.js)
    this.resident = new Resident(rt, this); // same edit, new amount: no model turn (resident.js)
    this.tasks = new Tasks(this); // runs another app hands over (tasks.js)
    this.reach = new Reach(); // is the local planner's server up? (reach.js)
    if (rt?.consent && !rt.consent.change) rt.consent.change = changeJudge(rt, this.reach, (m) => rt.log?.(m)); // words heard while a payment is asked (consent/change)
    this.early = new EarlyActions(rt); installDeciderHooks(this); // "open X" started while the user still speaks (early.js); who decides, by talking (decider-hooks.js)
    this.appMemory = new AppMemory(); rt?.apps?.warm(); // which app a spoken name means (aim.js)
    this.gateAhead = new GateAhead(this); // the live gate judges a steady partial before the take ends (gate-ahead.js)
    if (!brains.planner && rt?.cfg?.providers) this.plannerUsable(agentSettings(rt));
    if (rt && !rt.onStep) rt.onStep = (ev) => this.publish(ev);
    this.voiceSubs = new Set(); // spoken feedback: a live-video planner's own voice and its settings (voiceout.js)
    this.voice = new VoiceOut({ cast: (ev) => this.cast(ev), runOf: (b) => this.runOfBrain(b), save: rt?.cfg && ((v) => saveAgentSettings(rt, { voice: v }).voice), read: () => rt?.cfg && agentSettings(rt).voice, unvoiced: (run, text, gen) => this.lines.unvoiced(run, text, gen), claimOk: (run, text) => claimCheck(this.runs.get(run)?.verifier)(text), speaks: (run) => !!this.runs.get(run)?.speak, refresh: () => refreshCatalog(rt?.cfg?.account?.api, undefined, { force: true }) });
    refreshCatalog(rt?.cfg?.account?.api).catch(() => {}); // the voices the account offers (voiceconf.js)
    this.lines = new SpokenLines(this, { log: (s) => rt?.log?.(s) }); // outside live video: Gemini TTS through the account (tts.js)
  }

  publish(e) {
    const r = this.runs.get(e.run_id), ev = { seq: ++this.seq, ...e, ...(e.type === "final" && !e.lang && wordsLang(r?.instruction, r?.uiLang)) };
    this.events.push(ev);
    if (this.events.length > KEEP_EVENTS) this.events.splice(0, this.events.length - KEEP_EVENTS);
    for (const s of this.subs) s(ev);
    if (ev.type === "final" && ev.run_id) this.voice.end(ev.run_id);
    this.lines.observe(ev);
    if (e.source === "mcp") this.rt.log?.(`mcp-step ${e.agent ?? "unknown"} ${e.action ?? "step"}`);
    else this.rt.log?.(`agent ${e.run_id} ${e.type}${e.state ? ` ${e.state}` : ""}${e.name ? ` ${e.name}` : ""}`);
  }

  voicedLately(ms = 15_000) { return this.voice.lately(ms); } // what the apps may be saying now (voicecmd.js isEcho)
  listenVoice( /* voice events: GET /events listeners only, no seq, never logged */ fn, fresh = false) { if (fresh) this.voice.recent().forEach(fn); this.voiceSubs.add(fn); return () => this.voiceSubs.delete(fn); }
  cast(ev) { this.voice.remember(ev); for (const s of this.voiceSubs) s(ev); }
  runOfBrain(b) /* the unfinished run a realtime brain plans for: its own, else the run in progress */ { const r = [...this.runs.values()].find((x) => x.brain === b) ?? this.active; return r && !r.result ? r.id : null; }

  // Events after seq `after` (all kept events when undefined), then live ones until unsubscribed.
  subscribe(fn, after) {
    for (const ev of this.events) if (after === undefined || ev.seq > after) fn(ev);
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  provider(name, settings = {}) {
    const cfg = this.rt.cfg;
    const wanted = name ?? this.plannerName(settings);
    const p = cfg.providers.find((x) => x.name === wanted);
    if (!p && needsSignIn(this.rt, wanted)) throw Object.assign(new Error(`Sign in to use the default model, ${HOSTED_DEFAULT_MODEL}.`), { code: "no_model" });
    if (!p) throw new Error(`unknown provider "${wanted}"`);
    return p;
  }

  // The planner provider when the run names none (planner-pick.js): live video, a model pinned in the command bar,
  // a hosted model while a plan is active, a model the user set up, else the hosted default (free credits signed out).
  plannerName(settings = {}) { return plannerName(this.rt, settings, this.reach); }
  // false when the planner is a local model whose server does not answer (none installed): "auto"
  // then hands the words to the MCP agent, and the observer and intent check go without a model.
  plannerUsable(settings = {}) {
    if (this.brains.planner) return true;
    try { return this.reach.usable(this.provider(undefined, settings)); } catch { return false; }
  }

  brain(p, settings = {}) {
    if (this.brains.planner) return this.brains.planner(p);
    if (p.realtime) {
      if (!(settings.realtime ?? this.rt.cfg.agent?.realtime) && !directConfig(this.rt.cfg).enabled) throw new Error(`provider "${p.name}" is a realtime brain; enable agent.realtime in the config first`);
      const b = p.realtime === "doubao" ? new DoubaoBrain({ ...p, speech: settings.voice }) : new RealtimeBrain({ ...p, speech: settings.voice });
      // its own voice is the spoken feedback; each generation's token use is logged by modality (no content)
      // a Live generation's audio length and character count, logged in numbers (live-words.js); Doubao speaks another shape
      const words = p.realtime === "doubao" ? null : new LiveWords((t) => this.rt.log?.(`agent live: ${t}`));
      return Object.assign(b, { onVoice: (v) => { this.voice.hear(b, v); words?.push(v, isLate(b, v)); }, onOpen: () => this.rt.log?.(`agent live: session opened on ${p.model ?? p.name}`), onUsage: (u, n) => this.rt.log?.(`agent live: generation ${n} ${liveUsage(u)}`), onTrace: (t) => this.rt.log?.(`agent live: ${t}`) });
    }
    return new ChatBrain(plannerConfig(p, settings));
  }

  // The planner as a plain chat model, for point shots sent to "the model" (src/point/forward.js): null when
  // the planner is realtime or unreachable.
  pointBrain(settings = agentSettings(this.rt)) {
    if (this.brains.point) return this.brains.point();
    try {
      const p = this.provider(undefined, settings);
      if (!p || p.realtime || !this.reach.usable(p)) return null;
      return new ChatBrain({ ...plannerConfig(p, { reasoning: "off" }), agentMaxTokens: 1024 });
    } catch { return null; }
  }

  // Observer and reflector: agent.memoryProvider, else the planner's provider (not a realtime one).
  memoryBrain(settings, planner) {
    if (this.brains.memory) return this.brains.memory();
    if (!this.plannerUsable(settings)) return null;
    const p = this.rt.cfg.providers.find((x) => x.name === (settings.memoryProvider ?? planner.name));
    if (!p || p.realtime) return null;
    return new ChatBrain({ ...plannerConfig(p, { reasoning: "off" }), agentMaxTokens: 2048 });
  }

  // Start a run on a thread ("continue": the current one unless idle; "new"; "same": the current
  // one even if idle). A run in progress is stopped first, and the new run waits for it to settle
  // before it touches the thread log.
  start(instruction, { provider, maxTurns, context, thread = "continue", speak = false, uiLang, shortcutOnly = false, missingPermissions = null, side = false, words, split } = {}) { // side: beside the task in progress; words: the whole sentence, when this is a part of it; split: {ask, onParts}, whether it holds several tasks (sched.js)
    if (typeof instruction !== "string" || !instruction.trim()) throw new Error("instruction is required");
    if (!MODES.includes(thread)) throw new Error(`thread must be "continue" or "new"`);
    context = this.early.into(instruction, context);
    const switched = clearRun(this, instruction) ?? (provider || side ? null : switchRun(this, instruction)); // "擦掉" also after a finished run (steer)
    const direct = switched || shortcutOnly || side ? null : (appRun(this, instruction, { context, thread, speak }) ?? mathRun(this, instruction, { context, thread, speak, uiLang })); // direct.js / math-direct.js
    if (switched || direct) return switched ?? direct;
    const fast = side ? null : this.resident.tryStart(instruction, { context, thread, provider });
    if (fast) return fast;
    const settings = agentSettings(this.rt);
    if (this.channel.delegates(settings, provider)) return this.delegate(instruction, { context, thread, settings });
    const p = this.provider(provider, settings);
    let brain = this.brain(p, settings); // before the run in progress stops: a bad provider throws here
    const fallback = this.brains.planner ? null : new CloudFallback({ provider: p, providers: this.rt.cfg.providers, account: this.rt.account, build: (c) => this.brain(c, settings) });
    const prev = side ? null : this.active;
    if (prev && !prev.result) prev.stop();
    const t = side ? this.threads.make() : this.threads.pick(boardWords(instruction) ? "new" : thread); // a screen-board request reads the screen afresh (point/board-words.js)
    const limits = limitsFor(contextTokens(p));
    // A picture needs a planner that can design one: a local model only says so (provider canDraw overrides). The user's words: the
    // instruction and the thread's last few requests ("continue" on a drawing task keeps it one); in history, oldest first, the newest
    // picture request decides. A picture on the screen itself is a mark_screen drawing (point/screen-draw.js): no canvas note, no draw tool.
    const canDraw = p.canDraw ?? !isLocal(p), said = [instruction, ...t.log.filter((m) => m.role === "user" && m.meta?.kind !== "desk").slice(-4).map((m) => m.content)];
    const history = [...said.slice(1), instruction], onScreen = drawTarget(history) === "screen" && !boardWords(instruction), drawing = !onScreen && wantsDraw(history.map((content) => ({ role: "user", content })));
    if (onScreen) context = { ...context, screenDraw: true };
    if (wantsMark(said.slice(1).map((content) => ({ role: "user", content })))) context = { ...context, marked: true }; // "that is the wrong place" after a mark: it can be marked again
    // A picture is designed in one turn: the planner thinks harder for it (reasoning.js drawSettings).
    if (drawing && canDraw && drawSettings(p, settings) !== settings) brain = this.brain(p, drawSettings(p, settings));
    brain.failFast = true; // a used-up quota is told at once, never retried (fallback.js)
    const past = p.realtime ? this.memory.load() : t.past, systemOf = (now) => systemPrompt(settings, past, now, p) + (this.rt.cloud?.memoryBlock() ?? "") + (drawing ? drawNote(canDraw) : onScreen ? (canDraw ? screenDrawNote() : drawNote(false)) : "") + taskNotes([now, ...said.slice(1)], { mod: osWords().mod });
    const run = new AgentRun({
      id: randomUUID(), instruction, brain, rt: this.rt, emit: (e) => this.publish(e), thread: t, limits, context, canDraw, drawing,
      agent: agentName(p.model || p.name), screen: this.rt.screen ?? null, judge: !!this.rt.judge,
      preflight: preflightFor(this.rt, !!this.brains.planner), fallback: this.brains.fallback?.(p) ?? fallback,
      maxTurns: maxTurns ?? settings.maxTurns, creditCap: settings.taskCredits, // config agent.taskCredits; unset: credit-cap.js TASK_CREDITS
      shortcutOnly, missingPermissions,
      system: systemOf(instruction),
    });
    Object.assign(run, { provider: p.name, speak: !!speak, uiLang, live: !!p.realtime, side, skipClosing: skipClosingOn(settings), mergeSteps: mergeStepsOn(settings), closeJudged: closeJudgedOn(settings), onFixVoice: (text) => { if (run.live && run.speak) this.lines.say(run.id, text); } }); // speak: the app wants voice (tts.js); speed switches (closing.js, merge.js)
    aimRun(run, { apps: this.rt.apps, memory: this.appMemory, picture: canDraw ? this.rt.picture : null }); keptStart(run, context, words);
    voiceStart(run, context, this.brains.stage?.() ?? this.rt); // a spoken instruction works in front of the user (steer.js); after aim.js, whose refusals come first
    typedStart(run, context, settings); // a typed instruction shows the apps it works in, without taking the front (typed-show.js)
    run.lead = mcpLead(this, settings, instruction); // "mcp" with no agent attached: this planner stands in and says so
    if (split && !run.stateful) planAhead(run, split.ask(), { systemOf, onParts: (parts) => split.onParts(run, parts) });
    run.closed = run.start(prev?.closed).then(() => this.recordRun(run, p)).then(() => this.afterRun(run, settings, p, limits));
    this.runs.set(run.id, run);
    if (this.runs.size > KEEP_RUNS) this.runs.delete(this.runs.keys().next().value);
    if (!side) { this.active = run; this.lines.supersede(run.id); } // older runs' spoken lines stop (tts.js); a side task leaves them
    return run;
  }

  // One usage-log record per built-in run (docs/usage-log.md): its outcome and counts, never its words.
  recordRun(run, p) {
    if (!run.result) return;
    if (run.result.code === "free_used") this.rt.account?.free?.spent?.(); // stop planning on the spent free credits
    // A local planner that refused the connection: the next words go to the MCP agent (reach.js).
    if (isLocal(p) && /fetch failed|ECONNREFUSED/i.test(run.result.text ?? "")) this.reach.mark(p, false);
    const planner = isCloud(p.name) ? `hosted:${p.model ?? p.name}` : isLocal(p) ? "local" : "byok";
    this.rt.usage?.run({ result: run.result, message: run.endMessage, apps: [...run.appsUsed], planner, at: run.stats.started, flags: runFlags(run, isLocal(p)) });
  }

  // A run decided by the attached MCP agent, on a thread picked like start() does. The built-in
  // planner's provider sizes the thread's memory and observes it after the run (afterRun).
  delegate(instruction, { context, thread = "continue", settings = agentSettings(this.rt) } = {}) {
    const prev = this.active;
    if (prev && !prev.result) prev.stop();
    const t = this.threads.pick(boardWords(instruction) ? "new" : thread);
    let p = this.rt.cfg.provider;
    try { p = this.provider(undefined, settings); } catch { /* keep the vision provider */ }
    const limits = limitsFor(contextTokens(p));
    const run = this.channel.run({ id: randomUUID(), instruction, context, thread: t, emit: (e) => this.publish(e) });
    run.closed = run.start(prev?.closed).then(() => this.afterRun(run, settings, p, limits));
    this.runs.set(run.id, run);
    if (this.runs.size > KEEP_RUNS) this.runs.delete(this.runs.keys().next().value);
    this.active = run; this.lines.supersede(run.id);
    return run;
  }

  // Remember the run, free its images and state, and observe the thread in the background.
  afterRun(run, settings, p, limits) {
    const t = run.thread;
    const log = (s) => this.rt.log?.(s);
    try { this.memory.remember(run); } catch (e) { log(`agent: memory not saved: ${e.message}`); }
    try {
      t.save(t);
      t.compact();
      scheduleObservation(t, this.memoryBrain(settings, p), limits, log);
    } catch (e) { log(`agent: observation not started: ${e.message}`); }
    // Long-term memory (docs/account.md), when the user turned it on: in the background, never failing a run.
    this.rt.cloud?.pushObservations(t.observations).catch(() => {});
    run.release();
  }

  // Is a voice take meant for the agent? intent-check.js; behind a streaming planner, the live gate (live-gate.js).
  intent(text, options = {}) { return checkIntent(this, text, options); }
  warmGate() { return warmGate(this); } // the user speaks: open the live gate's connection now (live-gate.js)

  find(id) { return id ? this.runs.get(id) : this.active; }
  // Steer the run in progress. A finished run continues: the text starts a new run on its thread.
  steer(id, text, context) {
    if (typeof text !== "string" || !text.trim()) throw new Error("text is required");
    const run = this.find(id);
    if (!run) return null;
    if (run.switched || parseSwitch(text, this.rt.cfg.providers ?? [])) { if (!run.result) run.stop(); return this.start(text, { context, speak: run.speak }); } // "切到 MCP" said as a follow-up is a switch, never a task
    if (run.result) {
      const same = run.threadId != null && run.threadId === this.threads.current?.id;
      return this.start(text, { provider: run.provider, context, thread: same ? "same" : "continue", speak: run.speak });
    }
    this.voice.steered(run.id); steerRun(run, text, this.early.into(text, context), this.brains.stage?.() ?? this.rt); // spoken: in front, additions queued (steer.js)
    return run;
  }

  stop(id) {
    const run = this.find(id);
    run?.typedShow?.cancel?.();
    if (run && !run.result) run.stop();
    return run;
  }

  resetMemory() { this.threads.reset(); this.appMemory = new AppMemory(); }
  deciderInfo() { return deciderInfo(this); }

  setDecider(body = {}) {
    setDecider(this, body); afterDeciderPick(this, body); // "MCP agent only" with nothing attached starts Claude Code (decider-hooks.js)
    if (body.provider !== undefined) this.followPick(String(body.provider).trim());
    return this.deciderInfo();
  }

  // A pick in the model menu wins over the hosted default (issue #48): picking one of the user's own
  // providers turns "Use the hosted model" off, so plannerName stops overriding it; picking a hosted
  // chat model turns it back on. The streaming model is picked through live video, so it changes nothing.
  followPick(name) {
    const account = this.rt.account;
    const p = (this.rt.cfg.providers ?? []).find((x) => x.name === name);
    if (!p || p.realtime || !account?.setUseHosted || !(account.store?.load?.().token || account.free?.token)) return;
    const hosted = isCloud(p.name);
    if (hosted !== (account.hostedProvider() != null)) account.setUseHosted(hosted);
  }

  threadInfo() {
    const t = this.threads.current;
    if (!t) return { thread_id: null, observations: "", current_task: "", raw_messages: 0, observed_until: 0 };
    return {
      thread_id: t.id, observations: t.observations, current_task: t.currentTask, raw_messages: t.log.length,
      observed_until: t.observedUntil, pruned: t.pruned.size, observing: !!t.observing, idle: t.idle(),
    };
  }
}
