// The end of a take (take.js), in this order: stop the tool, end the capture, restore the test machine (the
// scenario's reset, the tool's disarm, the other tools unsilenced, what the clean frame changed), and only then
// transcode the recording. The transcode takes minutes on a long take; a take stopped meanwhile (its lane taken
// back, --max-min) must never leave the device and screen changed for the next test (2026-12-26).
//
// live: { running, rec, undo, state, fill, interrupted }; fill(result) adds the recording's numbers to the row.
// done() runs when nothing failed (take.js removes the saved clean-frame state).
//
// The end runs once: every later call (a signal during the normal end, a second signal) gets the same promise, so
// nobody exits while the restore is half done.
export function takeCleanup({ live, row, tool, scenario, unsilence, restore, done = () => {} }) {
  let running = null;
  const run = async () => {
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
    // Interrupted at any point, the restore and transcode included: the take failed, whatever came after.
    if (live.interrupted) row.error = `interrupted (${live.interrupted})`;
  };
  return () => (running ??= run());
}

// The SIGINT/SIGTERM handler: marks the take interrupted, waits for the one end (started now or already running),
// then exits 130. A second signal waits for the same end.
export function onInterrupt({ live, row, cleanup, exit = (code) => process.exit(code), log = (s) => console.log(s) }) {
  return async (sig) => {
    if (!live.interrupted) {
      live.interrupted = sig;
      if (row.error) row.error_before_interrupt = row.error;
      row.error = `interrupted (${sig})`;
    }
    await cleanup();
    log(JSON.stringify(row, null, 1));
    exit(130);
  };
}
