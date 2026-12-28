// The second step of a payment agreed to by voice: nothing is paid on "同意" alone. The box shows the amount and the
// user says it, on its own, or clicks Pay; 10 s without either cancels. The step plays nothing: the spoken question
// named the amount, and its echo must never count as the user's answer, so only speech that begins after the step
// opened is read. Any refusal closes the box; an amount that differs or is unclear asks again. A click on Pay in the
// first step still pays at once (routes.js): the step is for a spoken yes only. Words that are no amount may change the
// order (gate.js judgeChange); while they are judged, or with spoken answers off, an amount does not count.
import { judgeYes } from "./alone.js";
import { money, spokenAnswer } from "./phrase.js";
import { saidAmount, confirmsAmount } from "./said-amount.js";

export const STEP_MS = 10_000;
const AFTER_STEP_MS = 300; // speech counts from this long after the step opened
const NO_START_MS = 1200; // the same for an engine that cannot say when speech began
// A no in any form, alone or with the amount: "不，九十九", "不要付九十九", "cancel".
const REFUSAL = /不|别|別|没|沒|取消|算了|拒绝|拒絕|停|退出|\b(?:no|not|don ?t|do not|cancel|stop|never|decline|refuse)\b/i;

/** A spoken yes to a payment: open the amount step instead of paying. */
export function openAmountStep(gate, c) {
  const now = gate.now();
  clearTimeout(c.timer); // the step has its own 10 s
  c.step = { at: now, until: now + gate.stepMs, takes: [] };
  // Held like the question's own timer: an unref'd one let a test process end before the step closed.
  c.step.timer = setTimeout(() => gate.settle(c.id, false, "no amount"), gate.stepMs);
  gate.log(`consent: amount step opened (${c.event.amount ? "amount read" : "amount unclear: click only"})`);
  gate.cast(stepEvent(gate, c));
  return { answer: null, open: true, step: "amount" };
}

/** What the app shows in the step: the amount, and how long is left. `retry`: why the last words did not confirm it. */
export function stepEvent(gate, c, retry = null) {
  const shown = c.event.amount ? money(c.event.amount, c.event.lang ?? "en") : null; // "99 元", "$9.99": as the question said it
  return { type: "consent_step", consent_id: c.id, step: "amount", amount: c.event.amount, amount_text: shown, voice: !!c.event.amount, expires_in: Math.max(0, Math.round((c.step.until - gate.now()) / 1000)), retry };
}

/** Words heard while the step is open: {answer, open}. */
export function heardInStep(gate, c, text, startedAgo, { sounds = null, wordsAgo = null } = {}) {
  const now = gate.now(), kind = c.event.kind;
  const said = saidAmount(text);
  c.step.takes.push({ text, at: now });
  if (spokenAnswer(text, kind) === false || (!said && REFUSAL.test(text))) return gate.answered(c, false, "declined");
  const started = Number.isFinite(startedAgo) ? now - startedAgo : null;
  if (started != null ? started < c.step.at + AFTER_STEP_MS : now < c.step.at + NO_START_MS) return retry(gate, c, "before the amount step", "early");
  if (!said) { if (kind === "payment") gate.judgeChange(c, text); return retry(gate, c, "not an amount", "unclear"); } // it may change the order (item 1152)
  // Spoken answers off, or other words still being judged or judged after this began: the amount does not count (gate.js).
  if (c.voiceOff) return retry(gate, c, "spoken answers are off for this question: click Pay", "click");
  if (c.judging > 0 || (c.judgedAt != null && (started ?? now) < c.judgedAt)) return retry(gate, c, "an amount said before other words were judged", "alone");
  if (!c.event.amount) return retry(gate, c, "the amount is not readable: click only", "click");
  if (!confirmsAmount(said, c.event.amount)) return retry(gate, c, "a different amount", "different");
  const fits = (t) => confirmsAmount(saidAmount(t), c.event.amount);
  const judge = (left) => {
    if (gate.current !== c) return { answer: null, open: false };
    const r = judgeYes({ text, kind, fits, since: c.step.at, log: gate.speech.fresh ? gate.speech : null, sounds, earlier: [], wordsAt: Number.isFinite(wordsAgo) ? now - wordsAgo : null, question: { text: c.text, playedFrom: null, askedAt: c.step.at } });
    if (r.verdict === "alone") return gate.answered(c, true, "agreed by voice and amount");
    if (r.verdict === "no") return gate.answered(c, false, "declined");
    if (r.verdict === "pending" && left > 0) { setTimeout(() => judge(left - 1), 100).unref?.(); return { answer: null, open: true }; }
    return retry(gate, c, `an amount that does not count: ${r.why}`, "alone");
  };
  return judge(80);
}

function retry(gate, c, why, code) {
  gate.log(`consent: heard no amount (${why})`);
  if (gate.current === c) gate.cast(stepEvent(gate, c, code));
  return { answer: null, open: gate.current === c, step: "amount" };
}
