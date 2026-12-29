// A bench script that is not inside the live queue runs itself again under `openskydive queue`.
// It knows it is inside by OPENSKYDIVE_QUEUE_HELD. Should the queue ever fail to pass that down,
// the child would re-queue itself again, and its child too, without end (2026-12-25: about 8,800
// processes on a test Mac). The depth variable stops the chain at the second level.
export const DEPTH_ENV = "OPENSKYDIVE_REQUEUE_DEPTH";

// The environment for the re-queued child; throws when this process is itself a re-queued child.
export function requeueEnv(extra = {}, env = process.env) {
  const depth = Number(env[DEPTH_ENV] || 0);
  if (depth >= 1) {
    throw new Error(`already re-queued once (${DEPTH_ENV}=${depth}) but OPENSKYDIVE_QUEUE_HELD is not set: ` +
      "the live queue did not pass its hold down; stopping instead of queueing again");
  }
  return { ...env, ...extra, [DEPTH_ENV]: String(depth + 1) };
}
