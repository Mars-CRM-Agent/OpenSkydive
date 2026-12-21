// An unfinished task gets its credits back (founder 2026-12-21: "未完成任务，能不能退积分" → "可以退积分"). Every hosted
// call names its task as well as its receipt id (`?osd_task=<run id>`, chat.js), so the server binds the call to the task.
// When a run ends unfinished (the model said it could not finish, the completion check failed, or an error ended it;
// a stop the user asked for, and a run paused at its step budget that "continue" goes on from, are not refunded),
// the app asks POST /api/openskydive/refund {task, calls} once its receipts are in, and the server returns every
// credit those calls cost: only this task's calls, each call once, each task once. The number shown
// comes only from the server's answer:
//   billing.refunded  credits the server gave back (its answer; 0 when no call qualified)
//   billing.charged   what the run's hosted calls still cost after the refund
//   billing.refund    "cap" (today's refund limit is reached) or "unavailable" when the server refused or did not
//                     answer: the run stays billed and the apps say what it cost.

/** The most call ids one refund names (the server's MAX_CALLS). */
export const MAX_REFUND_CALLS = 400;

const round = (n) => Math.round(n * 1000) / 1000;

/** Asks the server to refund the run's hosted calls; returns `billing` with the server's numbers added. */
export async function refundRun(run, billing, ids) {
  const account = run.rt?.account;
  if (!account?.token || !account.api || !ids.length || !(billing?.charged > 0)) return billing;
  try {
    const r = await account.api.call("POST", "/api/openskydive/refund", { token: account.token, body: { task: run.id, calls: ids.slice(-MAX_REFUND_CALLS) } });
    const refunded = round(Number(r.refunded) || 0);
    run.rt.log?.(`agent ${run.id}: refunded ${refunded} credits for ${r.calls ?? 0} calls${r.already ? " (before)" : ""}`);
    return { ...billing, refunded, charged: round(Math.max(0, billing.charged - refunded)) };
  } catch (e) {
    run.rt.log?.(`agent ${run.id}: refund not made: ${e.message}`);
    return { ...billing, refund: e.code === "refund_cap" ? "cap" : "unavailable" };
  }
}
