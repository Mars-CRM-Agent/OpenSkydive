// One round of a take's poll loop (take.js record()): the scenario's readback, the follower and the
// frame watch, side by side. Every osascript call in it runs in the harness's resident pool
// (bench/compare/osa.js), so a round starts no osascript process: a loop of 20 or 200 rounds starts
// the same few workers and leaves WindowServer the same few dead-name ports. step-loop.js runs these
// rounds alone, with no recording and no tool, to measure that.
export async function pollRound({ scenario, watch, follow, at, t0 }) {
  const timed = scenario.readback().catch((e) => ({ pass: false, detail: `readback error: ${e.message}` }))
    .then((r) => ({ r, ms: Date.now() - at }));
  follow?.sample(at - t0);
  const [{ r, ms }] = await Promise.all([timed, watch.sample(at - t0)]);
  return { rb: r, readMs: ms };
}
