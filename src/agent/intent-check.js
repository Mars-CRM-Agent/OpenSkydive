// RunManager.intent (runs.js): is a voice take meant for the agent (intent.js)? A short take that is a whole request
// and nothing else starts at once (intent-local.js quickVerdict). Any other take is judged: a chat planner judges it
// with the memory provider, else the planner's own, reasoning off; behind a streaming planner the live gate's judges
// (live-gate.js: Ember, then Flare, else the user's own chat model) judge it, while a run is in progress too
// (founder 2026-12-25: talk to an audience during a drawing steered it and stopped it). A chat planner that cannot
// judge hands the take to the same judges. With no judge the wording decides (localVerdict: uncertain is left out).
// The task in progress and the agent's last reply give the take its context. `options` { rewrite, vocabulary }: the
// same call also returns the take cleaned up (intent.js).
import { ChatBrain } from "./chat.js";
import { agentSettings, plannerConfig } from "./settings.js";
import { classifyIntent } from "./intent.js";
import { beyondLead } from "./early.js";
import { gateModels, gateBrain, judgeLive } from "./live-gate.js";
import { quickVerdict, continues } from "./intent-local.js";
import { isDirect } from "./direct.js";
import { isCloud } from "../account/index.js";
import { directMath } from "./math-direct.js";
import { appRequest, sizeRequest } from "../apps/words.js";
import { confirmJoin } from "./join-check.js";

export async function checkIntent(runs, text, options = {}) {
  const { rt } = runs;
  const a = runs.active;
  const busy = !!a && !a.result;
  let brain = null, gate = null, settings = null, planner = null;
  if (runs.brains.intent) brain = runs.brains.intent();
  else {
    try {
      settings = agentSettings(rt);
      planner = runs.provider(undefined, settings);
      gate = options.ptt ? null : gateModels(rt, planner, settings, runs.reach); // push-to-talk is meant for the agent
      const p = rt.cfg.providers.find((x) => x.name === settings.memoryProvider) ?? quickJudge(rt, planner, settings, runs.reach) ?? rt.cfg.providers.find((x) => x.name === planner.name);
      const cfg = p && !p.realtime && runs.reach.usable(p) ? plannerConfig(p, { reasoning: "off" }) : null;
      // temperature 0: the same take gets the same verdict (a sampled "false" once dropped a clear command).
      const extra = { ...(cfg?.agentExtraBody ?? cfg?.extraBody ?? {}), temperature: 0 };
      if (cfg) brain = new ChatBrain({ ...cfg, agentExtraBody: extra, agentMaxTokens: options.rewrite ? 1024 : 256, timeoutMs: 10000 });
      else if (!gate && !options.ptt) gate = gateModels(rt, planner, settings, runs.reach, { any: true }); // no chat model of its own
    } catch (e) { rt.log?.(`agent: intent check has no model: ${e.message}`); }
  }
  // early.js: a take whose lead was already acted on. Only the lead alone ("打开计算器") skips the judge; a take
  // saying more is judged, and the judge's "no" stands, with or without the live gate ("打开计算器，是我小时候最喜欢做的事").
  const { early, verdict: fast } = runs.early.shortcut(text, options);
  const judged = gate?.length > 0;
  if (fast && !(judged && beyondLead(text, early.said))) { runs.gateAhead?.settle(text); return fast; }
  // "切到 Orca" and nothing else: the program does it and opens no live session (direct.js), so there is nothing to gate.
  if (judged && isDirect(runs, text)) { runs.gateAhead?.settle(text); rt.log?.("agent intent instruction by an app's name 0ms"); return { instruction: true, reason: "it only names an app to open or show", by: "app" }; }
  if (judged && directMath(text) != null) { runs.gateAhead?.settle(text); rt.log?.("agent intent instruction by math 0ms"); return { instruction: true, reason: "it asks for an arithmetic calculation", by: "math" }; }
  // "打开飞猪旅行" with no such app here: the judge decides it (direct.js hands it to the planner), not the wording.
  const pending = runs.heldTake.pending(), quick = (pending && continues(text)) || unknownApp(runs, text, judged) ? null : quickVerdict(text, options);
  if (quick) { if (pending) runs.heldTake.take(); runs.gateAhead?.settle(text); rt.log?.("agent intent instruction by local 0ms (a whole request)"); return quick; }
  if (options.ptt && !brain) return { instruction: true, reason: "push-to-talk is meant for the agent", by: "ptt" }; // nothing to rewrite with
  const running = busy ? (a.said ?? [a.instruction]).join(" / ") : null;
  const lastAnswer = a?.result?.text ?? runs.memory.load().at(-1)?.answer ?? null;
  const t0 = Date.now();
  const held = runs.heldTake.held, heldMs = held ? Date.now() - held.at : null;
  const before = runs.heldTake.take();
  const context = { running, lastAnswer, before };
  const ahead = judged ? await runs.gateAhead?.take(text, before) : (runs.gateAhead?.settle(text), null); // gate-ahead.js
  const first = judged
    ? (ahead?.by === "model" ? { ...ahead, ahead: true } : await judgeLive(gate, text, context, { build: runs.brains.gate ?? gateBrain, log: (s) => rt.log?.(s) }))
    : await classifyIntent(brain, text, context, options);
  // A request only once joined with the held take: judged once more as one sentence (join-check.js).
  const whole = { running, lastAnswer };
  const verdict = early ? first : await confirmJoin(first, { before, text, judge: (t) => (judged
    ? judgeLive(gate, t, whole, { build: runs.brains.gate ?? gateBrain, log: (s) => rt.log?.(s) })
    : classifyIntent(brain, t, whole, {})) });
  if (verdict.rejoined) rt.log?.("agent intent: the joined take judged whole reads as talk; left out");
  if (!verdict.instruction && verdict.by === "model") runs.heldTake.hold(text);
  // Its lead was opened from a partial, and the whole take is talk: the app opened for it is closed again.
  if (!verdict.instruction && early) runs.early.release(early, "the take was left out").catch(() => {});
  const how = verdict.gate?.model ? ` (live gate ${verdict.gate.model}, ${verdict.gate.tries} ${verdict.gate.tries > 1 ? "tries" : "try"}${verdict.ahead ? `, asked ahead ${verdict.gate.ms}ms` : ""})${callTime(verdict.gate.time)}` : "";
  rt.log?.(`agent intent ${verdict.instruction ? "instruction" : "ignored"} by ${verdict.by} ${Date.now() - t0}ms${how}${verdict.text !== undefined && verdict.text !== text.trim() ? ` (rewritten)` : ""}${before ? ` (after a held take ${heldMs}ms old)` : ""}${verdict.joined ? ` (joined with the take before)` : ""}${verdict.by === "fallback" ? ` (${verdict.reason})` : ""} — "${text.trim()}"`);
  const { gate: _g, ahead: _a, ...out } = verdict;
  return out;
}

/** The hosted chat planner (Mars-2.0 Flare) thinks before it answers: 2-3 s a take, and now and then past the 8 s limit
 *  (test Mac, normal mode, 2026-12-29). The account's Ember, the live gate's first judge, answers the same takes in about
 *  1 s; it judges them unless the user picked a model for it (agent.memoryProvider). */
export function quickJudge(rt, planner, settings, reach) {
  if (!isCloud(planner?.name)) return null;
  return (gateModels(rt, planner, settings, reach, { any: true }) ?? []).find((x) => /\bember\b/i.test(x.model ?? "")) ?? null;
}

/** True when, behind the live gate, the take only names an app this computer does not have, or only asks to resize the window ("放大一点" may be said to a person): the judge decides it (direct.js), not the wording. */
export function unknownApp(runs, text, judged) {
  return !!judged && !!runs.rt?.apps?.known?.length && (!!appRequest(text)?.only || !!sizeRequest(text));
}

const callTime = (t) => (!t ? "" : t.cut ? ` (call: first token ${t.first}ms, cut at the verdict ${t.done}ms)` : ` (call: headers ${t.sent}ms, first token ${t.first}ms, done ${t.done}ms, ${t.in}+${t.out} tokens)`);
