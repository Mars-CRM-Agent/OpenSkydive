// The outcome of a Mars-billed task, reported once by this service (docs/clients/mars-billing.md):
// POST <origin>/api/openskydive/mars/tasks/{task_id}/outcome with the task's credential. Only a statement: Mars settles
// refunds from its own settled calls. No amounts. Sent once per task and segment; redirects refused.
import { noRedirect } from "./brain.js";

const sent = new Set();

/** done, not_done (ended normally, task not achieved), stopped or error. */
export function outcomeState(result) {
  if (!result) return "error";
  if (result.state === "stopped") return "stopped";
  if (result.ok) return "done";
  return result.state === "error" ? "error" : "not_done";
}

export function outcomeBody(task, run) {
  const r = run.result ?? {};
  return {
    task_id: task.taskId, segment: task.segment, run_id: run.id, state: outcomeState(run.result),
    turns: r.turns ?? 0, tool_calls: r.tool_calls ?? 0, ms: r.ms ?? 0, call_ids: [...(run.brain?.marsCalls ?? [])],
    ...(r.code && { reason_code: String(r.code) }),
  };
}

export async function reportOutcome(task, run, { fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const key = `${task.taskId}#${task.segment}`;
  if (sent.has(key)) return { sent: false, duplicate: true };
  sent.add(key);
  const url = `${new URL(task.baseUrl).origin}/api/openskydive/mars/tasks/${encodeURIComponent(task.taskId)}/outcome`;
  const body = outcomeBody(task, run);
  const post = noRedirect(fetchImpl);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await post(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${task.credential()}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
      log(`mars: outcome ${body.state} for task ${task.taskId} segment ${task.segment}: HTTP ${res.status}`);
      return { sent: true, status: res.status, body };
    } catch (e) {
      if (attempt === 1 || e.code === "mars_redirect_refused") { log(`mars: outcome for task ${task.taskId} not sent: ${e.code ?? e.message}`); return { sent: false, error: e.code ?? "network", body }; }
    }
  }
  return { sent: false, body };
}

export const resetOutcomes = () => sent.clear(); // tests
