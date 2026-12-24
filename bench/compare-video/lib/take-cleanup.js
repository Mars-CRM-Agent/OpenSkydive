// The end of a take (take.js), in this order: stop the tool, end the capture, restore the test machine (the
// scenario's reset, the tool's disarm, the other tools unsilenced, what the clean frame changed), and only then
// transcode the recording. The transcode takes minutes on a long take; a take stopped meanwhile (its lane taken
// back, --max-min) must never leave the device and screen changed for the next test (2026-12-26).
//
// live: { running, rec, undo, state, done, fill }; fill(result) adds the recording's numbers to the row.
// done() runs when nothing failed (take.js removes the saved clean-frame state).
export function takeCleanup({ live, row, tool, scenario, unsilence, restore, done = () => {} }) {
  return async () => {
    if (live.done) return;
    live.done = true;
    const errors = [];
    const step = async (name, f) => { try { await f(); } catch (e) { errors.push(`${name}: ${e.message}`); } };
    if (live.running) await step("stop", () => tool.stop());
    if (live.rec) await step("recorder", () => live.rec.end());
    await step("reset", () => scenario.reset());
    await step("disarm", () => tool.disarm());
    await step("unsilence", () => unsilence(live.undo));
    if (live.state) errors.push(...(await restore(live.state)));
    // A take without its video failed, as when the transcode ran inside the recorded part.
    if (live.rec) await live.rec.complete().then((r) => live.fill?.(r), (e) => { row.error ??= e.message; });
    if (errors.length) row.cleanup_errors = errors;
    else done();
  };
}
