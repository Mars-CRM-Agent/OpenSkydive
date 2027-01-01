// The live-video gate (founder 2026-12-25): with a streaming planner (Mars-Live, or a live service on the user's
// own key), a voice take that would open a new live session is first judged by a small chat model, so talk with
// other people, a TV or thinking aloud never opens a session that is billed by the minute. A plain chat planner
// judges takes with itself (runs.js intent); a streaming one cannot, and before this every take passed unjudged.
//   - Judge: the account's Mars-1.8 Ember, then Mars-2.0 Flare (signed in); else the user's own chat model
//     (agent.memoryProvider, or the model they set up); none: the take passes as before (intent.js "no model").
//   - A take said while a run is in progress is judged too (founder 2026-12-25: talk to an audience steered a drawing
//     and stopped it). A short whole request ("停", "清空屏幕，再画一个函数") skips the judge (intent-local.js).
//   - The judge thinks with reasoning off, temperature 0, and answers only the verdict (no rewrite): one short reply.
//   - A judge that times out or answers something unreadable is asked once more (the next model, else the same);
//     a second failure leaves the take out (no session opens). A refusal for the account (signed out, credits used
//     up, 401/402) passes the take: the run then shows the account's own message, and the live service bills
//     nothing it refuses.
//   - The judge's HTTPS connection is opened while the user still speaks (warmGate): after a quiet spell a call on a
//     cold connection took about 2 s on the MBP (12 s idle, 2026-12-25), on a warm one about 1.1 s. The warm-up is a GET
//     whose body is read: after a HEAD answered with a body length (401, Content-Length 51) Node's fetch opened a second
//     connection for the call, so the warm-up saved nothing (MBP and Air through the studio proxy, 2026-12-28: first
//     token 2.1 s after a HEAD, 0.8 s after a GET; a new TLS connection costs 0.7-1.7 s there).
// The log names the model, the time and the verdict, never the words.
import { ChatBrain } from "./chat.js";
import { agentSettings, plannerConfig } from "./settings.js";
import { resolveApiKey } from "../config.js";
import { classifyIntent } from "./intent.js";
import { quotaGone } from "./failure.js";
import { reasoningLevel } from "./reasoning.js";
import { isCloud } from "../account/index.js";
import { ownPlanner } from "./planner-pick.js";

// Two tries must end inside the apps' 10 s wait for POST /agent/intent (AgentClient.swift, AgentClient.cs): a judge
// that cannot stop thinking (Flare: reasoning "low" at least) gets room to think and more time, else its answer is
// cut off mid-thought (bench 2026-12-25: 65 of 234 empty at 64 tokens).
const GATE = { quick: { tokens: 64, timeoutMs: 3500 }, thinking: { tokens: 512, timeoutMs: 5000 } };

const ember = (p) => /\bember\b/i.test(p.model ?? "");
const flare = (p) => /\bflare\b/i.test(p.model ?? "");

/**
 * The chat models that judge takes for streaming planner `planner`, best first (at most two), or null when the
 * planner is not a streaming one (unless `any`: a chat planner that cannot judge takes itself). [] when none can.
 */
export function gateModels(rt, planner, settings = {}, reach, { any = false } = {}) {
  if (!planner?.realtime && !any) return null;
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
  const { tokens, timeoutMs } = reasoningLevel(p, { reasoning: "off" }) === "off" ? GATE.quick : GATE.thinking;
  const extra = { ...(cfg.agentExtraBody ?? cfg.extraBody ?? {}), temperature: 0 };
  const brain = new ChatBrain({ ...cfg, fallbacks: [], agentExtraBody: extra, agentMaxTokens: tokens, timeoutMs });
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
    let answer = null, first = null;
    const watched = { turn: (a) => {
      const t = Date.now(), on = a.onText;
      return judge.turn({ ...a, onText: (x) => { first ??= Date.now() - t; on?.(x); } }).then((r) => (answer = r), (e) => { error = e; throw e; });
    } };
    const t1 = Date.now();
    const v = await classifyIntent(watched, text, context, {});
    steps.push(`${p.model ?? p.name} ${Date.now() - t1}ms${v.by === "fallback" ? ` failed (${v.reason})` : ""}`);
    const gate = { model: p.model ?? p.name, provider: p.name, tries: steps.length, ms: Date.now() - t0, calls: judge.calls ?? [], time: timing(answer) ?? { first, done: Date.now() - t1, cut: true } };
    if (v.by !== "fallback") return { ...v, gate };
    if (accountRefusal(error)) {
      log?.(`agent live gate: ${steps.join(", then ")}; passed for the account's own message`);
      return { instruction: true, reason: "the account refused the check", by: "fallback", gate };
    }
  }
  log?.(`agent live gate: ${steps.join(", then ")}; left out, no live session opened`);
  return { instruction: false, reason: "the check failed twice", by: "gate", gate: { model: null, tries: steps.length, ms: Date.now() - t0 } };
}

/** Where a judge call's time went (headers, first token, whole answer, tokens in and out), for the log; never the words. */
export function timing(r) {
  if (!r) return null;
  const u = r.usage ?? {};
  return { sent: r.sentMs ?? null, first: r.firstTokenMs ?? null, done: r.ms ?? null, in: u.input ?? u.prompt_tokens ?? null, out: u.output ?? u.completion_tokens ?? null };
}

// Node's fetch keeps an idle connection 4 s. A take said while a run goes on is judged only when it ends (gate-ahead.js),
// which the apps send about 2 s after the last words; a warm-up only on speech, at most every WARM_MS, could then be up
// to 3.5-4 s old and the call found the connection gone (Mac run 2026-12-28: first token about 1.0 s when asked ahead,
// about 2 s at the take's end). So a warm-up held back by WARM_MS is sent when WARM_MS is up: the last one comes at most
// WARM_MS after the speech stops.
const WARM_MS = 1500;

/**
 * Speech is being heard (voice/routes.js, POST /agent/early): when the next take would be judged by the gate, a GET
 * to the judge's server opens (or keeps) the connection its call will reuse. At most once per WARM_MS, the one held
 * back sent when WARM_MS is up; never Live. Before a take a hosted chat planner takes itself, two connections are opened,
 * one for the plan and one for the split asked beside it (split-ahead.js), with no sign-in: about 0.16 s less for the
 * first call (Windows test PC, 2027-01-01). A user's own server gets no such request. `timers` for tests.
 */
export function warmGate(runs, { fetch: f = fetch, now = Date.now(), timers = globalThis } = {}) {
  const wait = WARM_MS - (now - (runs.gateWarmed ?? 0));
  if (wait > 0) {
    if (!runs.gateWarmLater) {
      runs.gateWarmLater = timers.setTimeout(() => { runs.gateWarmLater = null; warmGate(runs, { fetch: f, timers }); }, wait);
      runs.gateWarmLater?.unref?.();
    }
    return false;
  }
  runs.gateWarmed = now;
  try {
    const settings = agentSettings(runs.rt);
    const planner = runs.provider(undefined, settings), judges = gateModels(runs.rt, planner, settings, runs.reach), chat = !judges && isCloud(planner?.name);
    const p = chat ? planner : judges?.[0];
    if (!p?.baseUrl) return false;
    const key = chat ? null : resolveApiKey(p);
    // The body is read so the connection goes back to the pool for the call (a HEAD's did not, see above).
    for (let i = 0; i < (chat ? 2 : 1); i++) f(`${p.baseUrl.replace(/\/+$/, "")}/models`, { method: "GET", headers: key ? { authorization: `Bearer ${key}` } : {} }).then((r) => r.arrayBuffer?.()).catch(() => {});
    return true;
  } catch { return false; }
}
