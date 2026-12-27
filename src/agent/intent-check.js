// RunManager.intent (runs.js): is a voice take meant for the agent (intent.js)? A chat planner judges it with the
// memory provider, else the planner's own, reasoning off; a streaming planner's take that would open a new live
// session goes through the live gate (live-gate.js). The task in progress and the agent's last reply give the take
// its context. `options` { rewrite, vocabulary }: the same call also returns the take cleaned up (intent.js).
import { ChatBrain } from "./chat.js";
import { agentSettings, plannerConfig } from "./settings.js";
import { classifyIntent } from "./intent.js";
import { beyondLead } from "./early.js";
import { gateModels, gateBrain, judgeLive } from "./live-gate.js";
import { isDirect } from "./direct.js";

export async function checkIntent(runs, text, options = {}) {
  const { rt } = runs;
  const a = runs.active;
  const busy = !!a && !a.result; // a live session is already open for it: steers and "stop" are never judged
  let brain = null, gate = null, settings = null, planner = null;
  if (runs.brains.intent) brain = runs.brains.intent();
  else {
    try {
      settings = agentSettings(rt);
      planner = runs.provider(undefined, settings);
      gate = busy || options.ptt ? null : gateModels(rt, planner, settings, runs.reach); // push-to-talk is meant for the agent
      const p = rt.cfg.providers.find((x) => x.name === (settings.memoryProvider ?? planner.name));
      const cfg = p && !p.realtime && runs.reach.usable(p) ? plannerConfig(p, { reasoning: "off" }) : null;
      // temperature 0: the same take gets the same verdict (a sampled "false" once dropped a clear command).
      const extra = { ...(cfg?.agentExtraBody ?? cfg?.extraBody ?? {}), temperature: 0 };
      if (cfg) brain = new ChatBrain({ ...cfg, agentExtraBody: extra, agentMaxTokens: options.rewrite ? 1024 : 256, timeoutMs: 10000 });
    } catch (e) { rt.log?.(`agent: intent check has no model: ${e.message}`); }
  }
  // early.js: a take whose lead was already acted on. Behind the live gate only the lead alone ("打开计算器") skips
  // the judge; a take saying more is judged, and the judge's "no" stands.
  const { early, verdict: fast } = runs.early.shortcut(text, options);
  const judged = gate?.length > 0;
  if (fast && !(judged && beyondLead(text, early.said))) { runs.gateAhead?.settle(text); return fast; }
  // "切到 Orca" and nothing else: the program does it and opens no live session (direct.js), so there is nothing to gate.
  if (judged && isDirect(runs, text)) { runs.gateAhead?.settle(text); rt.log?.("agent intent instruction by an app's name 0ms"); return { instruction: true, reason: "it only names an app to open or show", by: "app" }; }
  const running = busy ? (a.said ?? [a.instruction]).join(" / ") : null;
  const lastAnswer = a?.result?.text ?? runs.memory.load().at(-1)?.answer ?? null;
  const t0 = Date.now();
  const held = runs.heldTake.held, heldMs = held ? Date.now() - held.at : null;
  const before = runs.heldTake.take();
  const context = { running, lastAnswer, before };
  const ahead = judged ? await runs.gateAhead?.take(text, before) : (runs.gateAhead?.settle(text), null); // gate-ahead.js
  const verdict = judged
    ? (ahead?.by === "model" ? { ...ahead, ahead: true } : await judgeLive(gate, text, context, { build: runs.brains.gate ?? gateBrain, log: (s) => rt.log?.(s) }))
    : await classifyIntent(brain, text, context, options).then((v) => (early ? { ...v, instruction: true } : v));
  if (!verdict.instruction && verdict.by === "model") runs.heldTake.hold(text);
  const how = verdict.gate?.model ? ` (live gate ${verdict.gate.model}, ${verdict.gate.tries} ${verdict.gate.tries > 1 ? "tries" : "try"}${verdict.ahead ? `, asked ahead ${verdict.gate.ms}ms` : ""})` : "";
  rt.log?.(`agent intent ${verdict.instruction ? "instruction" : "ignored"} by ${verdict.by} ${Date.now() - t0}ms${how}${verdict.text !== undefined && verdict.text !== text.trim() ? " (rewritten)" : ""}${before ? ` (after a held take ${heldMs}ms old)` : ""}${verdict.joined ? " (joined with the take before)" : ""}${verdict.by === "fallback" ? ` (${verdict.reason})` : ""}`);
  const { gate: _g, ahead: _a, ...out } = verdict;
  return out;
}
