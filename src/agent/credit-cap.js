// A per-task cap on hosted-model credits (founder 2026-12-22, issue #37 follow-up: one task used a whole plan).
// Between turns the run reads the server's receipts of its hosted calls (receipts.js, GET /api/openskydive/me?calls=)
// and sums what the answered calls cost. It pauses before the next model call when that sum has reached the cap, or
// when one more call like the last one would pass it. A pause is not an unfinished task: nothing of it is refunded,
// and "continue" goes on from it with a fresh cap, like a run paused at its turn budget. A call that still pushed the
// sum past the cap is refunded by name (refund.js), so a task never costs more than the cap.
//
// Default TASK_CREDITS = 100 credits (US$1.00), from production usage 2026-12-19..22 (hosted runs joined to their
// calls by account, device and time): successful runs p95 18, p99 66 credits; 30 of 6,391 (0.47%) went past 100.
// Of 2,416 unfinished runs, 55 went past 100 and spent 4,589 credits beyond it. Starter grants 300 credits, so one
// runaway task now takes at most a third of it. `agent.taskCredits` in config.json overrides it; 0 turns the cap off.
import { MAX_REFUND_CALLS } from "./refund.js";
import { speechLang } from "./narrate.js";

export const TASK_CREDITS = 100;
export const CODE = "credit_cap";
const READ_MAX = 50; // receipts one /me?calls= read returns (the server's receipts::MAX_READ)

const round = (n) => Math.round(n * 1000) / 1000;
const callIds = (run) => [...new Set((run.brains ?? [run.brain]).flatMap((b) => b?.calls ?? []))];

/** The cap for a run: its `creditCap` (config `agent.taskCredits`), else TASK_CREDITS; 0 or less means none. */
export const capOf = (run) => {
  const n = Number(run.creditCap ?? TASK_CREDITS);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * What the run's answered hosted calls cost so far, from the server's receipts, in call order:
 * `{ spent, last, calls: [{id, credits}] }`, or null (no cap, signed out, no hosted call, or no answer).
 */
export async function spentSoFar(run, ids = callIds(run)) {
  const account = run.rt?.account;
  if (!capOf(run) || !account?.token || !account.api || !ids.length) return null;
  // A receipt does not change once written, so each id is read until it has one (READ_MAX per request, the server's).
  const known = (run.capReceipts ??= new Map());
  const missing = ids.slice(-MAX_REFUND_CALLS).filter((id) => !known.has(id));
  for (let i = 0; i < missing.length; i += READ_MAX) {
    let r;
    try { r = await account.api.call("GET", `/api/openskydive/me?calls=${missing.slice(i, i + READ_MAX).join(",")}`, { token: account.token }); } catch (e) { run.rt.log?.(`agent ${run.id}: credit cap: receipts not read: ${e.message}`); return null; }
    if (!Array.isArray(r?.calls)) return null; // a server without receipts
    for (const c of r.calls) if (c?.id) known.set(c.id, c);
  }
  const calls = ids.map((id) => known.get(id)).filter((c) => c?.outcome === "ok").map((c) => ({ id: c.id, credits: Number(c.credits) || 0 }));
  const spent = round(calls.reduce((n, c) => n + c.credits, 0));
  return { spent, last: calls.at(-1)?.credits ?? 0, calls };
}

/** Whether the next model call must wait: the cap is reached, or one more call like the last would pass it. */
export const overCap = (cap, { spent, last }) => cap > 0 && (spent >= cap || spent + last > cap);

/** Whether one check may lag a turn: four more calls like the last stay under half the cap (no receipt yet: a cap of 50 or more). */
export const roomy = (cap, used) => (used ? used.spent + 4 * used.last < cap / 2 : cap >= 50);

/** The calls to refund so the task costs at most `cap`: every call from the one whose cost first passes it. */
export function pastCap(cap, calls) {
  let sum = 0;
  const i = calls.findIndex((c) => (sum = round(sum + c.credits)) > cap);
  return i < 0 ? [] : calls.slice(i);
}

const TEXT = {
  "zh-Hans": (cap, spent) => `这个任务已用掉 ${spent} 积分，达到单次任务上限 ${cap} 积分，已先暂停，超出上限的部分不会扣除。回复“继续”会接着做，再给它最多 ${cap} 积分；也可以把任务拆小一点重新发。`,
  "zh-Hant": (cap, spent) => `這個任務已用掉 ${spent} 點數，達到單次任務上限 ${cap} 點數，已先暫停，超出上限的部分不會扣除。回覆「繼續」會接著做，再給它最多 ${cap} 點數；也可以把任務拆小一點重新發。`,
  en: (cap, spent) => `Paused: this task has used ${spent} credits, its limit of ${cap} credits per task. Nothing past the limit is charged. Reply "continue" to go on with up to ${cap} more credits, or send a smaller task.`,
};

/** The pause text in the user's language (their words decide, as for speech). */
export function capText(run, cap, spent, text = TEXT) {
  const lang = speechLang(run.instruction, "en");
  return (text[lang] ?? text.en)(cap, round(Math.min(spent, cap)));
}

// Mars-Live (realtime.js liveSpend): a live session has no per-call receipts, so its spend is what each generation's
// token counts cost at Live's rates. The run pauses before the next generation when the spend reached the cap or one
// more generation like the last would pass it, so it stops below the cap and there is nothing to refund.
const LIVE_TEXT = {
  "zh-Hans": (cap, spent) => `这个任务已用掉约 ${spent} 积分，再做一步就会超过单次任务上限 ${cap} 积分，已先暂停。回复“继续”会接着做，再给它最多 ${cap} 积分；也可以把任务拆小一点重新发。`,
  "zh-Hant": (cap, spent) => `這個任務已用掉約 ${spent} 點數，再做一步就會超過單次任務上限 ${cap} 點數，已先暫停。回覆「繼續」會接著做，再給它最多 ${cap} 點數；也可以把任務拆小一點重新發。`,
  en: (cap, spent) => `Paused: this task has used about ${spent} credits, and one more step would pass its limit of ${cap} credits per task. Reply "continue" to go on with up to ${cap} more credits, or send a smaller task.`,
};

function liveCap(run, cap, used) {
  if (!overCap(cap, used)) return null;
  run.code = CODE;
  run.rt.log?.(`agent ${run.id}: paused at the live credit cap (about ${used.spent} of ${cap} credits)`);
  return run.finish(false, capText(run, cap, used.spent, LIVE_TEXT), "error", `paused: credit cap ${cap} reached`);
}

/**
 * Checked before each model turn after the first: the run's result when the cap stops it, else null. A call past the
 * cap is refunded first, so the receipts the final event reads already say so.
 */
export async function creditCap(run) {
  const cap = capOf(run);
  const live = run.brain?.liveSpend;
  if (live) return liveCap(run, cap, live);
  const ids = callIds(run);
  if (!cap || ids.length === (run.capChecked ?? 0)) return null; // no new hosted call since the last check
  run.capChecked = ids.length;
  // Far from the cap the receipts are read while the next turn runs, not before it (about 0.1 s a turn): the next check
  // has them. Close to it, or with a small cap, the turn waits for them as it always did.
  await run.capReading;
  if (roomy(cap, run.capUsed)) { run.capReading = spentSoFar(run, ids).then((u) => { run.capUsed = u ?? run.capUsed; }, () => {}); return null; }
  const used = (run.capUsed = await spentSoFar(run, ids));
  if (!used || !overCap(cap, used)) return null;
  const extra = pastCap(cap, used.calls);
  if (extra.length) {
    const account = run.rt.account;
    try {
      const r = await account.api.call("POST", "/api/openskydive/refund", { token: account.token, body: { task: run.id, calls: extra.map((c) => c.id) } });
      run.rt.log?.(`agent ${run.id}: credit cap ${cap}: refunded ${Number(r?.refunded) || 0} credits past it`);
    } catch (e) { run.rt.log?.(`agent ${run.id}: credit cap ${cap}: refund past it not made: ${e.message}`); }
  }
  run.code = CODE;
  run.rt.log?.(`agent ${run.id}: paused at the credit cap (${used.spent} of ${cap} credits)`);
  return run.finish(false, capText(run, cap, used.spent), "error", `paused: credit cap ${cap} reached`);
}
