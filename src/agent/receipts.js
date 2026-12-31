// Credit receipts of a run (issue #43, founder 2026-12-21: a failed or recovered call must be shown as free or
// refunded, never as "failed" and charged). Every hosted model call (the plan's cloud models) carries an id
// (?osd_call=, also as x-openskydive-call); the server writes a receipt per id (what it cost: ok calls their credits, failed, aborted
// aborted and refused calls 0, waived fallback calls 0) and GET /api/openskydive/me?calls=<ids> returns them. When a run had trouble (a fallback,
// a retry, or it ended without an answer), its final event carries `billing` built only from those receipts:
//   { calls, failed, failed_credits, waived, charged }
//     calls           hosted calls the server has a receipt for
//     failed          of them, the ones that failed, were interrupted or refused
//     failed_credits  what those cost (0: the server never bills them)
//     waived          the cloud model's fallback calls the server did not bill (fallback.js; past the server's daily
//                     cap they are billed and count in charged instead)
//     charged         what the run's answered and billed hosted calls cost
// A run whose failing planner was the user's own key, a relay or a local model made no hosted call for that
// failure: `billing.failed` is 0, and the apps say the failed call used the user's own key, not OpenSkydive credits.
// Signed out (no credits exist) it is all zeros; when the server does not answer there is no `billing` (the apps
// then say nothing about credits rather than guess). A stop the user asked for is not trouble.
import { randomUUID } from "node:crypto";
import { refundRun } from "./refund.js";

export const newCallId = () => `osd-${randomUUID()}`;

// Status lines while a run recovers, in states the apps translate (Runtime.strings, resw Word_*): "retrying" with
// the wait, "switching" with the model it moves to. No "failed" or "error" word: the run is still going.
export function retryStatus(r) {
  if (r.switched_to) return ["switching", r.switched_to];
  return ["retrying", `${Math.max(1, Math.round(r.wait_ms / 1000))} s`];
}

// The hosted call ids of every brain the run used.
const callIds = (run) => [...new Set((run.brains ?? [run.brain]).flatMap((b) => b?.calls ?? []))];

// Whether a run's credits are worth telling: it fell back, a model call was retried, or it ended without an answer.
const troubled = (run, ok) => !ok || !!run.fallback?.used || (run.brains ?? [run.brain]).some((b) => (b?.troubles ?? 0) > 0);

/** The run's `billing` from the server's receipts, or null (nothing to tell, no account, or no answer). */
export async function runBilling(run, ok, { wait = (ms) => new Promise((r) => setTimeout(r, ms)), refund = true } = {}) {
  // OPENSKYDIVE_RECEIPTS=1 (cost benches): every run reads its receipts, so its final event says what it cost.
  if (!troubled(run, ok) && process.env.OPENSKYDIVE_RECEIPTS !== "1") return null;
  const account = run.rt?.account;
  const token = account?.token;
  const ids = callIds(run).slice(-50);
  // Signed out there are no account receipts. An unfinished task on free credits is not refunded; instead, mark
  // refund: "sign_in" so both apps prompt the user to sign in (founder 2026-12-24).
  const refunding = !ok && refund;
  if (!token || !account?.api || !ids.length) {
    const signIn = !token && refunding && ids.length > 0 && !!account?.free?.token && run.code !== "free_used" && !run.browserOff;
    return { calls: 0, failed: 0, failed_credits: 0, waived: 0, charged: 0, ...(signIn && { refund: "sign_in" }) };
  }
  // Receipts are written right after each call ends; read again so the last one is in. An unfinished run waits a little
  // longer and is refunded even when some receipts never come (a call that never reached the server has none and cost
  // nothing): it must never stay charged because one receipt is missing.
  let calls = [];
  for (let i = 0; ; i++) {
    try {
      const r = await account.api.call("GET", `/api/openskydive/me?calls=${ids.join(",")}`, { token });
      if (!Array.isArray(r.calls)) return null; // a server without receipts: say nothing rather than guess
      calls = r.calls;
    } catch (e) { run.rt.log?.(`agent ${run.id}: receipts not read: ${e.message}`); return null; }
    if (calls.length >= ids.length) break;
    if (i === (refunding ? 4 : 2)) { run.rt.log?.(`agent ${run.id}: ${ids.length - calls.length} receipts missing`); if (!refunding) return null; break; }
    await wait(700);
  }
  const bad = calls.filter((c) => !["ok", "waived", "refunded"].includes(c.outcome));
  const sum = (list) => Math.round(list.reduce((n, c) => n + (Number(c.credits) || 0), 0) * 1000) / 1000;
  const waived = calls.filter((c) => c.outcome === "waived").length;
  const billing = { calls: calls.length, failed: bad.length, failed_credits: sum(bad), waived, charged: sum(calls.filter((c) => c.outcome === "ok")) };
  // A run that did not finish gets its credits back (refund.js); `ok` is true for a stop the user asked for, and a
  // run paused at its step budget (`refund: false`) is not final: "continue" goes on from it.
  return refunding ? refundRun(run, billing, callIds(run)) : billing;
}
