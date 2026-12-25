// POST /agent/stop answers once the run has ended, not when the stop was asked for (PR #228: a Stop the app showed as
// done while the run went on). `stopped` is true only for a run that has a result; the app sends Stop again until it
// is, so a stop that did not take is never shown as one. Each stop is logged with what came of it.
export const STOP_WAIT_MS = 5000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Stops run `id` (the active run without one) and waits up to `waitMs` for it to end: {run_id, stopped, state}, or null. */
export async function stopAndWait(runs, id, { waitMs = STOP_WAIT_MS } = {}) {
  const run = runs.stop(id);
  const log = runs.rt?.log;
  if (!run) { log?.(`agent stop ${id ?? "(active)"}: no such run`); return null; }
  const end = Date.now() + waitMs;
  while (!run.result && Date.now() < end) await sleep(25);
  log?.(`agent ${run.id} stop: ${run.result ? `ended ${run.result.state}` : `still running after ${waitMs} ms`}`);
  return { run_id: run.id, stopped: !!run.result, state: run.result?.state ?? "running" };
}
