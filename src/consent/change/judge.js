// Words heard while a payment question is open: does the user change the order (item 1152)? Accepted on 2026-12-28:
// the hosted Ember judges first; when it says the order changes, the hosted Flare confirms. Reasoning "minimal",
// temperature 0, 2.8 s a try, 6 s in all. A first judge that fails or runs out of time leaves the words unjudged (no
// spoken yes counts, the buttons still do); a confirming judge that fails closes the question (asking again costs less
// than a stuck user). Not signed in, no usable hosted model: unjudged as well. Any change here needs a new acceptance.
import { ChatBrain } from "../../agent/chat.js";
import { plannerConfig } from "../../agent/settings.js";
import { parseVerdict } from "../../agent/intent.js";
import { isCloud } from "../../account/index.js";
import { BOX_PROMPT } from "./prompt.js";

export const ATTEMPT_MS = 2800, DEADLINE_MS = 6000, TRIES = 3, PAUSE_MS = 100;
const ember = (p) => /\bember\b/i.test(p.model ?? ""), flare = (p) => /\bflare\b/i.test(p.model ?? "");

/** The judges, first and confirming, or [] when there are none: hosted only, as accepted. */
export function changeModels(rt, reach) {
  if (process.env.OPENSKYDIVE_CHANGE_JUDGE === "off") return []; // field tests: as when no hosted judge can be used
  if (!rt?.account?.store?.load?.()?.token) return [];
  const hosted = (rt.cfg?.providers ?? []).filter((p) => isCloud(p.name) && !p.realtime && (reach?.usable?.(p) ?? true));
  const first = hosted.find(ember), second = hosted.find(flare);
  return first && second ? [first, second] : [];
}

/** A judge for provider `p` as accepted: reasoning minimal where the model has the setting, a short verdict. */
export function changeBrain(p) {
  const cfg = plannerConfig(p, { reasoning: "off" }), extra = { ...(cfg.agentExtraBody ?? cfg.extraBody ?? {}), temperature: 0 };
  if ("reasoning_effort" in extra) extra.reasoning_effort = "minimal";
  const brain = new ChatBrain({ ...cfg, fallbacks: [], agentExtraBody: extra, agentMaxTokens: 256, timeoutMs: ATTEMPT_MS });
  brain.failFast = true;
  return brain;
}

/**
 * Judges `message` (context.js) with `models` = [first, confirming]. Resolves { change: true | false | null, by, why, ms }:
 * null when the first judge gave no verdict in time. `build(p)` makes a judge (changeBrain, or a fake in tests).
 */
export async function judgeChange(models, message, { build = changeBrain, now = () => Date.now(), log = () => {} } = {}) {
  const t0 = now(), signal = AbortSignal.timeout(DEADLINE_MS);
  if (models.length < 2) return { change: null, by: "none", why: "no hosted judge", ms: 0 };
  for (const [i, p] of models.entries()) {
    let v = null, err = null;
    // At most TRIES a judge, as many as fit the time; a try that fails at once waits a little before the next.
    for (let k = 0; !v && k < TRIES && now() - t0 < DEADLINE_MS - 300; k++) {
      const t1 = now();
      try {
        const out = await build(p).turn({ messages: [{ role: "system", content: BOX_PROMPT }, { role: "user", content: message }], signal: AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_MS)]) });
        v = parseVerdict(out.text); if (!v) err = "unreadable";
      } catch (e) { err = String(e?.message ?? e).slice(0, 80); }
      if (!v && now() - t1 < PAUSE_MS) await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    if (!v) {
      log(`consent: change judge ${p.model} gave no verdict (${err})`);
      return i === 0 ? { change: null, by: p.model, why: err, ms: now() - t0 } : { change: true, by: p.model, why: `confirming judge failed: ${err}`, ms: now() - t0 };
    }
    if (!v.instruction) return { change: false, by: p.model, why: v.reason, ms: now() - t0 };
  }
  return { change: true, by: models.at(-1).model, why: "both judges", ms: now() - t0 };
}
