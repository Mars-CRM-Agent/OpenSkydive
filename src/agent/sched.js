// Instruction scheduling (founder 2026-12-25): words that come while a task runs either correct or add to that task
// (the run takes them in: loop.js steer, judged per instruction), or start an unrelated task that runs beside it with
// its own cursor, thread and result. Config agent.concurrent, on by default (founder 2026-12-31); `false`, which the
// user sets, turns it off, and then every word steers the task in progress as before.
// Rules, safest first: a run waiting on the user (hand_to_user) gets the next words; "停" stops the newest task and
// "全部停下" all of them; words that send, pay or delete, or that correct, never start a task beside another; a task
// beside another needs the model to call it separate (unsure: in order, in the task in progress); at most MAX_RUNS
// tasks at once. Two tasks never share an app or the desktop: claims.js makes the later one wait.
import { AppClaims } from "./claims.js";
import { ChatBrain } from "./chat.js";
import { quickEffort } from "./quick-effort.js";
import { canPlanAhead } from "./split-ahead.js";
import { agentSettings, plannerConfig } from "./settings.js";

export const MAX_RUNS = 3;
/** Scheduling is on unless the user turned it off (agent.concurrent false); a setting they made either way stands. */
export const concurrentOn = (settings) => settings?.concurrent !== false;
const EDGE = /^[\s，,。.;；、!！?？]+|[\s，,。.;；、!！?？]+$/g;
const STOP_ALL = /^(?:全部|全都|都|所有(?:任务)?|一起)(?:给我)?(?:停|停下|停止|停掉|别做了)(?:来|吧)?$|^stop (?:all|everything)(?: now)?$/i;
const STOP = /^(?:停|停下|停止|停一下|先停|别做了)(?:吧)?$|^stop(?: it| now)?$/i;
const RISKY = /发送|发给|发出去|付款|支付|转账|购买|下单|删除|删掉|清空|\b(?:send|pay|purchase|buy|delete|remove)\b/i;
const CHANGE = /不对|不是|不要|别|取消|算了|换成|换一?个|改成|改为|重新|错了|搞错|\b(?:no|not|cancel|instead|actually|undo|wrong|rather)\b/i;
const bare = (s) => String(s ?? "").replace(EDGE, "").trim();
const live = (r) => r && !r.result && !r.stopped;

const PROMPT = "A desktop agent is doing a task for the user, who just said more. Decide whether the new words belong to the task in " +
  "progress (they add to it, correct it, answer its question, or name the same document, window or app) or are a separate task " +
  "that can run beside it in another app. Answer with exactly one word: SAME, SEPARATE or UNSURE.";

/** The rule verdict for words said while `run` works, before any model: stop_all, stop, steer, or null (ask the model). */
export function ruleKind(run, text, waiting) {
  const t = bare(text);
  if (STOP_ALL.test(t)) return "stop_all";
  if (STOP.test(t)) return "stop";
  if (waiting) return "steer"; // a run waiting on the user: the words are its answer
  if (RISKY.test(t) || CHANGE.test(t)) return "steer";
  return null;
}

export class Scheduler {
  constructor(runs, { brain } = {}) {
    this.runs = runs;
    this.brainOf = brain;
    this.state = new Map(); // run id -> last status state
    runs.rt.claims ??= new AppClaims();
    runs.subscribe((e) => {
      if (e.type === "status" && e.run_id) this.state.set(e.run_id, e.state);
      if (e.type === "final" && e.run_id) { const r = runs.runs.get(e.run_id); if (r) runs.rt.claims.release(r); this.state.delete(e.run_id); }
    });
  }

  on(settings = agentSettings(this.runs.rt)) { return concurrentOn(settings) && !this.runs.channel?.delegates?.(settings); }
  alive() { return [...this.runs.runs.values()].filter(live); }
  waiting() { return this.alive().find((r) => this.state.get(r.id) === "waiting") ?? null; }

  // POST /agent/steer: where words said during a task go. Returns the run that took them (or the side run started).
  async steer(id, text, context) {
    const run = this.runs.find(id);
    if (!this.on() || !live(run)) return this.runs.steer(id, text, context);
    const waiting = this.waiting();
    const kind = ruleKind(run, text, !!waiting) ?? (this.alive().length >= MAX_RUNS ? "steer" : await this.ask(run, text));
    this.runs.rt.log?.(`sched: ${kind} "${bare(text).slice(0, 40)}"`);
    if (kind === "stop_all") { for (const r of this.alive()) r.stop(); return run; }
    if (kind === "stop") { const r = this.newest(); r?.stop(); return r ?? run; }
    if (kind === "side") return announce(this.runs, this.runs.start(text, { context, side: true, speak: run.speak }), run);
    return this.runs.steer((waiting ?? run).id, text, context);
  }

  newest() { return this.alive().sort((a, b) => (b.stats?.started ?? 0) - (a.stats?.started ?? 0))[0] ?? null; }

  // The small model's verdict: "side" only for a clear SEPARATE; anything else keeps the words in the run, in order.
  async ask(run, text) {
    const brain = this.brainOf ? this.brainOf() : this.smallBrain();
    if (!brain) return "steer";
    const said = (run.said ?? [run.instruction]).map((s) => `- ${String(s).slice(0, 200)}`).join("\n");
    const apps = [...(run.appsUsed ?? [])].slice(0, 6).join(", ") || "none yet";
    try {
      const out = await brain.turn({
        messages: [{ role: "system", content: PROMPT },
          { role: "user", content: `Task in progress (the user's words so far):\n${said}\nApps it used: ${apps}\nNew words: ${bare(text).slice(0, 300)}` }],
        signal: AbortSignal.timeout(8000),
      });
      this.runs.rt.log?.(`sched: verdict ${String(out.text ?? "").trim().slice(0, 20) || `none (${out.finishReason})`}`);
      return /^\W*SEPARATE\b/i.test(String(out.text ?? "")) ? "side" : "steer";
    } catch (e) { this.runs.rt.log?.(`sched: no verdict (${String(e?.message ?? e).slice(0, 60)}); in order`); return "steer"; }
  }

  // The independent tasks of one sentence (startScheduled), or [instruction].
  async split(instruction) {
    const brain = this.brainOf ? this.brainOf() : this.smallBrain();
    if (!brain) return [instruction];
    try {
      const out = await brain.turn({ messages: [{ role: "system", content: SPLIT_PROMPT }, { role: "user", content: bare(instruction).slice(0, 600) }], effort: quickEffort(brain.cfg), signal: AbortSignal.timeout(8000) });
      const list = JSON.parse(String(out.text ?? "").match(/\[[\s\S]*\]/)?.[0] ?? "null");
      const parts = Array.isArray(list) ? list.map((s) => bare(s)).filter(Boolean).slice(0, MAX_RUNS) : [];
      this.runs.rt.log?.(`sched: split into ${parts.length || 1}`);
      return parts.length > 1 ? parts : [instruction];
    } catch (e) { this.runs.rt.log?.(`sched: no split (${String(e?.message ?? e).slice(0, 60)})`); return [instruction]; }
  }

  // The planner's model with reasoning off and temperature 0 (as runs.intent): no live or unreachable model. 256 tokens as
  // intent.js: some models still think with reasoning off, and 16 ran out in thinking with no answer (Air smoke 2026-12-26).
  smallBrain() {
    try {
      const settings = agentSettings(this.runs.rt);
      const p = this.runs.provider(undefined, settings);
      if (p.realtime || !this.runs.reach?.usable?.(p)) return null;
      const cfg = plannerConfig(p, { reasoning: "off" });
      return new ChatBrain({ ...cfg, agentExtraBody: { ...(cfg.agentExtraBody ?? cfg.extraBody ?? {}), temperature: 0 }, agentMaxTokens: 256, timeoutMs: 8000 });
    } catch { return null; }
  }
}

// A task the scheduler started (or split off): {type: "task", run_id, instruction, beside, agent?, agent_id?}, so every client
// can tell the tasks apart and report each on its own; a task beside another names the cursor its steps will use. Clients that do not know the event drop it.
function announce(runs, run, beside) {
  if (beside) run.taskNo = 1 + [...runs.runs.values()].filter((r) => r.taskNo || r === beside).length; // 2, 3: its cursor's number
  const own = run.taskNo ? { agent: `${run.agent} ${run.taskNo}`, agent_id: `planner:${run.agent}@${run.taskNo}` } : {}; // as its steps (loop.js onStep)
  runs.publish({ type: "task", run_id: run.id, instruction: String(run.instruction).slice(0, 200), beside: beside?.id ?? null, ...own });
  return run;
}

export const schedulerOf = (runs) => (runs.sched ??= new Scheduler(runs));

/** POST /agent/steer: through the scheduler when agent.concurrent is on, else straight to the run as before. */
export async function steerScheduled(runs, id, text, context) {
  if (!runs.sched && !concurrentOn(agentSettings(runs.rt))) return runs.steer(id, text, context);
  return schedulerOf(runs).steer(id, text, context);
}

// One sentence with several tasks ("在计算器算 12×9，同时在文本编辑写一行字，再打开日历"): split by the small model only into tasks that
// are independent (nothing one needs from another, no order the user asked for); the first runs as the bar's task, the rest
// beside it (at most MAX_RUNS in all), and tasks on one app still run one after another (claims.js). Anything else, a
// failed or unclear split included, stays one task. Asked to split only tasks "in different apps", the model kept "苹果 in
// steer-sa; 香蕉 in sched-x; 橙子 in steer-sb" as one task in nearly every take on both platforms (scheduling bench
// three-in-one, 2026-12-29), so the task beside the others never ran beside them. Words that put tasks in order ("先…然后")
// keep them one task: tasks on one app only take turns (claims.js), in no set order.
const JOINED = /[，,；;]|然后|同时|另外|还有|顺便|\b(?:and|then|also)\b/i;
const SPLIT_PROMPT = "Split the user's request to a desktop agent into separate tasks when they are independent: none needs another's " +
  "result, and the user did not ask for an order between them. Tasks in different apps, or in different documents " +
  "of one app, are independent unless one uses what another makes or finds, or the user orders them (first ... " +
  "then, after ..., 先…然后, 先…再, …以后再, 等…再). Keep in one task, in the user's order, the steps on the same document, " +
  "steps where one uses another's result (copy then paste, calculate then write the result down, search then send " +
  "it), and steps the user put in order. Words such as 同时, 另外, also or at the same time mean no order. Return a " +
  "JSON array of the tasks in the user's words, each naming its own app and document, e.g. [\"task one\", \"task " +
  "two\"]. If the request is one task, or you are unsure, return a one-element array with the request unchanged.";

/** POST /agent: one start, or several side by side when agent.concurrent is on and the words hold independent tasks. */
export async function startScheduled(runs, instruction, opts = {}) {
  const on = concurrentOn(agentSettings(runs.rt)) && !runs.channel?.delegates?.(agentSettings(runs.rt));
  const several = on && JOINED.test(instruction) && bare(instruction).length >= 8;
  const beside = (first, parts) => {
    announce(runs, first, null);
    for (const text of parts.slice(1, MAX_RUNS)) announce(runs, runs.start(text, { context: opts.context, side: true, speak: opts.speak, uiLang: opts.uiLang, words: instruction }), first);
  };
  // The run plans while the split is asked (split-ahead.js); a request the program does itself never asks for one.
  if (several && canPlanAhead(instruction, opts.context)) return runs.start(instruction, { ...opts, words: instruction, split: { ask: () => schedulerOf(runs).split(instruction), onParts: beside } });
  const parts = several ? await schedulerOf(runs).split(instruction) : [instruction];
  const first = runs.start(parts[0], { ...opts, words: instruction }); // what the user typed, not a model's split of it (kept-apps.js)
  if (parts.length > 1) beside(first, parts);
  return first;
}
