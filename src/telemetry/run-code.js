// Why a built-in run ended unfinished, as one usage-log code (docs/usage-log.md "Run end codes"). Before these
// codes every such end read `other`, so a run the planner itself called not done could not be told from a crash
// (report osd-success-drop-20261231, F2). Only the run's internal end message (AgentRun.endMessage, set by the
// code, never the user's words), two flags and the fixed no-answer sentence are read; no text leaves the device.
// The server accepts these codes from Mars_CRM 0.1.1 with migration *_openskydive_activity_error_codes; an older
// server drops a record that carries one.

export const RUN_CODES = ["not_done", "not_verified", "high_risk", "no_answer", "credit_cap", "turn_budget", "not_front", "local_down"];

const NO_ANSWER = /The model gave no answer\.\s*$/; // loop.js: an empty final reply

/**
 * The run end code, or null to fall back to errorCode(message).
 * message: the run's end message ("said not done", "not verified", "high-risk app", "paused: …").
 * text: the run's final text, read only for the fixed no-answer sentence.
 * notFront: the app the user asked for did not come to the front (aim.js arrive).
 * localDown: the local planner model server did not answer (fallback reason "local", or a refused connection).
 */
export function runEndCode({ message, text, notFront = false, localDown = false } = {}) {
  const m = String(message ?? "");
  if (localDown) return "local_down";
  if (/^paused: credit cap\b/.test(m)) return "credit_cap";
  if (/^paused: (?:it used its budget|it is going in circles)/.test(m)) return "turn_budget";
  if (m === "said not done" || m === "said it failed") return notFront ? "not_front" : "not_done";
  if (m === "not verified") return "not_verified";
  if (m === "high-risk app") return "high_risk";
  if (!m && NO_ANSWER.test(String(text ?? ""))) return "no_answer";
  return null;
}

/** The flags runEndCode needs, from a finished AgentRun and whether its planner is a local model. */
export const runFlags = (run, local) => ({
  notFront: !!run.aim?.notFront,
  localDown: run.fallback?.failed?.reason === "local" || (local && /fetch failed|ECONNREFUSED/i.test(run.result?.text ?? "")),
});
