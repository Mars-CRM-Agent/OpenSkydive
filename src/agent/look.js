// The answer check's own look at an app (verify.js lookNow): an observe with a screenshot in the
// app's lane, shown to the HUD and the trace as an observe step, so the planner is not asked to
// spend two model turns on it. Returns the observe result ({app, text, state, image}) or null.
const OWNER = "openskydive:agent"; // the built-in agent owns the element indices it reads (loop.js)

export async function lookFor(run, app, signal) {
  if (signal?.aborted || !run.rt?.run) return null;
  run.emit({ type: "tool", name: "observe", args: { app, screenshot: true, check: true }, state: "started" });
  const t0 = Date.now();
  const out = await run.rt.run(() => run.observe({ app, screenshot: true, check: true }), { reset: false, app, owner: OWNER, label: `OpenSkydive check ${app}` })
    .catch((e) => ({ text: `error: ${e.message}` }));
  run.emit({ type: "tool", name: "observe", state: out.state ? "done" : "failed", ms: Date.now() - t0, note: out.text.slice(0, 300), ...(out.timing && { timing: out.timing }) });
  if (out.state) run.latest?.set(app, out.state);
  return out;
}
