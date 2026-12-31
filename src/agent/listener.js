// The voice listener (route A, docs/voice-realtime.md): a Gemini Live session that hears the user's microphone
// directly, with no speech recognizer before it and no /agent/intent call, and drives the run manager through
// three tools: start_task, steer_task and stop_task. It serves whatever planner executes the task (a hosted
// model, a local one, Claude or an attached MCP agent); a realtime planner's own session takes the audio itself
// while it runs (src/agent/audio.js). The model never speaks: what it says is dropped. It is told the task
// state when the session opens and again as runs start and end ([bracketed] context it does not answer).
// Live sessions end now and then (about 10 minutes, or a network error): the listener opens a new one, and
// gives up after three failures in a row.
import { agentSettings } from "./settings.js";
import { assertCanRun } from "./permgate.js";
import { liveProvider, openLive, tidy, NO_LIVE_KEY } from "../voice/live.js";
import { exitCommand } from "./exitcmd.js";
import { liveCredits } from "./live-cost.js";

const HAN = /\p{Script=Han}/u;

export const LISTENER_TOOLS = [
  { name: "start_task", description: "Give the computer agent a new task. A task in progress is stopped first.",
    parameters: { type: "object", properties: { instruction: { type: "string", description: "The request as one clear instruction in the user's language; names, numbers and quoted text exactly as said." } }, required: ["instruction"] } },
  { name: "steer_task", description: "Correct or add to the task in progress, or continue the task that just finished on the same thread.",
    parameters: { type: "object", properties: { text: { type: "string", description: "Only the new words, as an instruction in the user's language." } }, required: ["text"] } },
  { name: "stop_task", description: "Stop the task in progress.", parameters: { type: "object", properties: { reason: { type: "string" } } } },
  { name: "not_for_me", description: "What was said is not a request to the computer (talk to people, thinking aloud, a question to oneself, filler). Changes nothing.",
    parameters: { type: "object", properties: { reason: { type: "string" } } } },
];

export const LISTENER_PROMPT = `You are the ears of OpenSkydive, an agent that operates this computer. You hear the user's microphone directly. You never talk: after each thing the user says, you call exactly one of your tools.
- The user asks the computer to do something: start_task, with the request written as one clear instruction. Keep names, numbers and quoted text exactly as said.
- Never translate: an instruction or correction said in Chinese is written in Chinese, one said in English in English.
- While a task is running, a correction or an addition to it ("no, the red one", "and then save it") is steer_task with just the new words; a different request is start_task.
- "Stop", "cancel", "never mind", "停", "停下", "算了", "别做了" while a task runs: stop_task.
- Right after a task finished, a follow-up about it ("now the same for March", "undo that") is steer_task: it continues on the same thread.
- Speech addressed to another person (a name, "honey", "老婆", a question to someone in the room or on a call), thinking aloud, filler words, background audio or media: not_for_me. A request only counts when it asks the computer to act ("open…", "write…", "click…", "帮我…", "打开…"). A question is not a task unless it asks the computer to look something up ("look up…", "帮我查…"): a question said to oneself or to someone else is not_for_me.
- When in doubt, not_for_me: a missed request is simply said again, while a wrong task acts on the user's computer.
Lines in [brackets] are the task state, not the user speaking; never answer them.`;

// Judge only (voice-duplex.js): "打开计算器这种事，我小时候最爱干了" was let through in every round on its first words.
const JUDGE_NOTE = "\nYou judge one take. Hear all of it first: it is a request only when asking the computer to act now is the point of the whole sentence. Words that open like a command and go on to remember, describe, comment on or quote something, an idiom or a saying, or what somebody said, did or likes to do, are not_for_me. A request that also gives its reason is still a request.";
const PTT_NOTE = "\nThe user is holding the talk key: what they say now is meant for the computer, so always call a tool.";
const MAX_PENDING = 16000 * 2 * 5; // 5 s of PCM16 while the session opens

export class Listener {
  // send(v): a message to the app. onLive(v): every Live message (transcripts). open (tests): in place of openLive.
  // onAnswer(): a tool call was acted on (each spoken turn ends in exactly one).
  // hosted: listen on the account's Mars-Live (voice-direct, full duplex) rather than the user's own Gemini key.
  constructor({ runs, send = () => {}, onLive = () => {}, onFail = () => {}, onAnswer = () => {}, ptt = false, context = null, open = openLive, hosted = false, brainMode = "planner", judgeOnly = null, names = null }) {
    // judgeOnly(verdict): only judge the take ({name, text}); the task itself already runs (voice-duplex.js).
    Object.assign(this, { runs, send, onLive, onFail, onAnswer, ptt, context, open, hosted, brainMode, judgeOnly, names });
    this.session = null;
    this.pending = [];
    this.pendingBytes = 0;
    this.failures = 0;
    this.closed = false;
    this.known = new Set(); // runs the session was told about
  }

  async start() {
    await this.prepare();
    await this.connect();
  }

  // Picks the provider and its key (a missing key is refused at once) without opening a session.
  async prepare() {
    const settings = agentSettings(this.runs.rt);
    const { provider, apiKey } = liveProvider(this.runs.rt.cfg.providers, settings.provider, { hosted: this.hosted });
    if (!apiKey) throw new Error(NO_LIVE_KEY);
    this.provider = provider;
    this.apiKey = apiKey;
    if (this.hosted && this.brainMode === "live") this.brain = provider.name;
    this.off = this.runs.subscribe((ev) => this.event(ev), this.runs.seq);
  }

  // Waiting for speech (listen-wait.js): the session opens on speech, closes after a quiet spell, and one that
  // Live ends is opened again only by the next speech.
  get awake() { return Boolean(this.session || this.opening); }

  wake() {
    if (this.awake || this.closed) return;
    this.lazy = true;
    this.opening = this.connect().catch((e) => this.onFail(e)).finally(() => { this.opening = null; });
  }

  sleep() {
    const s = this.session;
    this.session = null;
    this.pending = [];
    this.pendingBytes = 0;
    s?.close();
  }

  async connect() {
    const s = await this.open({
      provider: this.provider, apiKey: this.apiKey, tools: LISTENER_TOOLS,
      system: `${LISTENER_PROMPT}${this.judgeOnly ? JUDGE_NOTE : ""}${this.ptt ? PTT_NOTE : ""}${this.names ? `\n${this.names}` : ""}\n\n${this.state()}`,
      onMessage: (v) => this.message(v),
      onClose: () => this.reopen(),
    });
    if (this.closed) { s.close(); return; }
    this.session = s;
    this.failures = 0;
    for (const p of this.pending.splice(0)) s.audio(p);
    this.pendingBytes = 0;
  }

  reopen() {
    this.session = null;
    if (this.closed || this.lazy) return;
    if (++this.failures > 3) { this.onFail(new Error("Gemini Live keeps closing the voice session")); return; }
    setTimeout(() => { if (!this.closed) this.connect().catch(() => this.reopen()); }, 300 * this.failures);
  }

  // Words from a call are spoken: such a task works in front (stage.js) and may look at the main screen (docs/screen-context.md).
  spokenContext() { return { ...this.context, input: "voice" }; }

  // The task state in words, for the system instruction and for [context] notes.
  state() {
    if (this.judgeOnly) return "[No task is running.]"; // the judge's own task is not one the user started
    const a = this.runs.active;
    if (a && !a.result) return `[A task is running: ${(a.said ?? [a.instruction]).join(" / ")}]`;
    if (a?.result) return `[No task is running. The last task was: ${a.instruction}. It ended: ${String(a.result.text ?? "").slice(0, 300)}]`;
    return "[No task is running.]";
  }

  audio(pcm) {
    if (this.session) return this.session.audio(pcm);
    if (this.lazy && !this.opening) return; // asleep: nothing is kept for a session that is not opening
    if (this.pendingBytes + pcm.length > MAX_PENDING) return;
    this.pending.push(pcm);
    this.pendingBytes += pcm.length;
  }

  end() { this.session?.audioEnd(); }

  close() {
    this.closed = true;
    this.off?.();
    this.session?.close();
    this.session = null;
  }

  // Tool calls are dispatched first, so one that ends the take is in flight before its transcript is final.
  message(v) {
    if (this.hosted && v.usageMetadata) { // what each Mars-Live generation of the listener costs (live-cost.js), for the log
      const c = liveCredits(v.usageMetadata);
      if (c) { this.spent = +((this.spent ?? 0) + c.credits).toFixed(3); this.runs.rt?.log?.(`voice listener: generation in ${c.input} out ${c.output} tokens, ${c.credits} credits (session ${this.spent})`); }
    }
    this.heard = (this.heard ?? "") + (v.serverContent?.inputTranscription?.text ?? "");
    const calls = v.toolCall?.functionCalls ?? [];
    if (calls.length) {
      this.said = tidy(this.heard);
      this.heard = "";
      // "退出" / "stop" (exitcmd.js) is answered by the word list, whatever tool the model picked for it.
      const exit = exitCommand(this.said);
      this.inflight = (exit ? this.exit(calls, exit) : this.answer(calls)).catch(() => {});
    }
    this.onLive(v);
  }

  async answer(calls) {
    const responses = [];
    for (const c of calls) responses.push({ id: c.id, name: c.name, response: { result: await this.dispatch(c.name, c.args ?? {}) } });
    this.session?.toolResponse(responses);
    this.onAnswer();
  }

  // The user ended the voice session: the task in progress stops, the app collapses the bar (or quits, "app").
  async exit(calls, kind) {
    const a = this.runs.active;
    if (a && !a.result) this.runs.stop(a.id);
    this.send({ type: "dispatch", action: "exit", exit: kind, text: this.said });
    this.session?.toolResponse(calls.map((c) => ({ id: c.id, name: c.name, response: { result: "The user ended the voice session." } })));
    this.onAnswer();
  }

  // Runs one tool call against the run manager; returns what the model is told.
  async dispatch(name, args) {
    const runs = this.runs;
    if (this.judgeOnly) { this.judgeOnly({ name, text: String(args.instruction ?? args.text ?? "") }); return name === "not_for_me" ? "Nothing done." : "Started."; }
    if (runs.rt?.consent?.pending) return "Nothing done: the user is answering a payment question."; // audio.js passes the words on
    try {
      const a = runs.active;
      const running = a && !a.result;
      if (name === "not_for_me") {
        this.send({ type: "ignored" });
        return "Nothing done.";
      }
      if (name === "stop_task") {
        if (!running) return "No task is running.";
        this.send({ type: "dispatch", action: "stop", run_id: a.id });
        runs.stop(a.id);
        return "Stopped.";
      }
      let text = String((name === "start_task" ? args.instruction : args.text) ?? "").trim();
      // Now and then the model writes Chinese speech in English (2 of 120 bench lines): the user's own words go instead.
      if (this.said && HAN.test(this.said) && text && !HAN.test(text)) text = this.said;
      if (!text) return "error: no words to send";
      if (name === "steer_task" && running) {
        await assertCanRun(runs, a.provider);
        this.send({ type: "dispatch", action: "steer", text, run_id: a.id });
        runs.steer(a.id, text, this.spokenContext());
        return "Sent to the running task.";
      }
      if (name !== "start_task" && name !== "steer_task") return `error: unknown tool ${name}`;
      const follow = name === "steer_task" && a?.result;
      // brain: the provider that executes a task the listener starts (voice-direct's agent.voiceDirect.brain "live":
    // the same Mars-Live, as a realtime planner that takes the instruction as text); undefined: the user's planner.
    await assertCanRun(runs, follow ? a.provider : this.brain);
      // The app starts showing the run before the service names it, as for a typed task.
      this.send({ type: "dispatch", action: follow ? "continue" : "start", text });
      const run = follow ? runs.steer(a.id, text, this.spokenContext()) : runs.start(text, { context: this.spokenContext(), thread: "continue", ...(this.brain && { provider: this.brain }) });
      this.known.add(run.id);
      this.send({ type: "started", run_id: run.id });
      return follow ? "Continued the last task." : "Started.";
    } catch (e) {
      this.send({ type: "error", error: e.message, code: e.extra?.code ?? "dispatch" }); // a code: the voice session goes on
      return `error: ${e.message}`;
    }
  }

  // Run events: the session hears when a task starts (typed, or from another app) and when it ends.
  event(ev) {
    if (!this.session || !ev.run_id) return;
    if (ev.type === "final") return this.session.note(this.state());
    if (ev.type === "status" && ev.state === "planning" && !this.known.has(ev.run_id)) {
      this.known.add(ev.run_id);
      this.session.note(this.state());
    }
  }
}
