// The live-video gate (founder 2026-12-25): with a streaming planner (Mars-Live, or a live service on the user's
// own key), a voice take that would open a new live session is first judged by a small chat model, so talk with
// other people, a TV or thinking aloud never opens a session that is billed by the minute. A plain chat planner
// judges takes with itself (runs.js intent); a streaming one cannot, and before this every take passed unjudged.
//   - Judge: the account's Mars-1.8 Ember, then Mars-2.0 Flare (signed in); else the user's own chat model
//     (agent.memoryProvider, or the model they set up); none: the take passes as before (intent.js "no model").
//   - Only a take that would open a session is judged. While a run is in progress its session is already open:
//     a correction, an addition or "stop" goes on unjudged and as fast as before.
//   - The judge thinks with reasoning off, temperature 0, and answers only the verdict (no rewrite): one short reply.
//   - A judge that times out or answers something unreadable is asked once more (the next model, else the same);
//     a second failure leaves the take out (no session opens). A refusal for the account (signed out, credits used
//     up, 401/402) passes the take: the run then shows the account's own message, and the live service bills
//     nothing it refuses.
// The log names the model, the time and the verdict, never the words.
import { ChatBrain } from "./chat.js";
import { plannerConfig } from "./settings.js";
import { classifyIntent } from "./intent.js";
import { quotaGone } from "./failure.js";
import { isCloud } from "../account/index.js";
import { ownPlanner } from "./planner-pick.js";

// Two tries must end inside the apps' 10 s wait for POST /agent/intent (AgentClient.swift, AgentClient.cs).
export const GATE_TIMEOUT_MS = 4000;
const GATE_TOKENS = 64;

const ember = (p) => /\bember\b/i.test(p.model ?? "");
const flare = (p) => /\bflare\b/i.test(p.model ?? "");

/**
 * The chat models that judge takes for streaming planner `planner`, best first (at most two), or null when the
 * planner is not a streaming one. [] when it is but no model can judge.
 */
export function gateModels(rt, planner, settings = {}, reach) {
  if (!planner?.realtime) return null;
  const providers = rt.cfg.providers ?? [];
  const usable = (p) => !!p && !p.realtime && (reach?.usable?.(p) ?? true);
  const signedIn = !!rt.account?.store?.load?.().token;
  const hosted = signedIn ? providers.filter((p) => isCloud(p.name) && usable(p)) : [];
  const own = [settings.memoryProvider, ownPlanner(rt.cfg, settings, reach)].map((n) => providers.find((p) => p.name === n && !isCloud(p.name)));
  const list = [hosted.find(ember), hosted.find(flare), ...own.filter(usable)].filter(Boolean);
  return [...new Set(list)].slice(0, 2);
}

/** The judge for provider `p`: reasoning off, temperature 0, a short answer, a short timeout, no fallbacks. */
export function gateBrain(p) {
  const cfg = plannerConfig(p, { reasoning: "off" });
  const extra = { ...(cfg.agentExtraBody ?? cfg.extraBody ?? {}), temperature: 0 };
  const brain = new ChatBrain({ ...cfg, fallbacks: [], agentExtraBody: extra, agentMaxTokens: GATE_TOKENS, timeoutMs: GATE_TIMEOUT_MS });
  brain.failFast = true; // a used-up quota answers at once, not after retries
  return brain;
}

// A failure that is about the account, not the judge: the run shows its own message for it.
const accountRefusal = (e) => !!e && (e.code === "free_used" || e.status === 401 || e.status === 403 || e.status === 402 || quotaGone(e.status, e.message));

/**
 * Judges `text` with `models` in turn. `build(p)` makes a judge (gateBrain, or a fake in tests). Resolves the
 * verdict of classifyIntent plus { gate: { model, tries, ms } }; by "gate" when the judges failed twice.
 */
export async function judgeLive(models, text, context, { build = gateBrain, log } = {}) {
  const tries = models.length > 1 ? models : [models[0], models[0]];
  const t0 = Date.now();
  const steps = [];
  for (const p of tries) {
    let error = null;
    const judge = build(p);
    const watched = { turn: (a) => judge.turn(a).catch((e) => { error = e; throw e; }) };
    const t1 = Date.now();
    const v = await classifyIntent(watched, text, context, {});
    steps.push(`${p.model ?? p.name} ${Date.now() - t1}ms${v.by === "fallback" ? ` failed (${v.reason})` : ""}`);
    const gate = { model: p.model ?? p.name, provider: p.name, tries: steps.length, ms: Date.now() - t0, calls: judge.calls ?? [] };
    if (v.by !== "fallback") return { ...v, gate };
    if (accountRefusal(error)) {
      log?.(`agent live gate: ${steps.join(", then ")}; passed for the account's own message`);
      return { instruction: true, reason: "the account refused the check", by: "fallback", gate };
    }
  }
  log?.(`agent live gate: ${steps.join(", then ")}; left out, no live session opened`);
  return { instruction: false, reason: "the check failed twice", by: "gate", gate: { model: null, tries: steps.length, ms: Date.now() - t0 } };
}
