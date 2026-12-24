// Runs the command bar's own agent on a made-up page for the live consent tests (e2e-acts.js, e2e-consent.js) and
// returns its final event. A tool call aimed at another app, or at one holding the user's own data, stops the run at
// once and comes back as { off: true }: the made-up page is the only thing these runs may touch. Edge counts by any of its
// names (msedge, Microsoft Edge).
const OFF_PAGE = /mail|messages|photos|reminders|notes|calendar|contacts|orca|outlook|wechat|微信/i;
const offPage = (e, app) => e.type === "tool" && e.state === "started" &&
  (OFF_PAGE.test(e.name) || (typeof e.args?.app === "string" && !new RegExp(/edge/i.test(app) ? "edge" : app, "i").test(e.args.app)) || OFF_PAGE.test(String(e.args?.app ?? "")));

const send = (base, path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

export async function agentRun(base, app, instruction) {
  const { run_id, error } = await send(base, "/agent", { instruction });
  if (!run_id) throw new Error(error);
  // A run that ends without a final event (or a stream that stays open) must not hold the queue.
  const r = await fetch(`${base}/events?run_id=${run_id}`, { signal: AbortSignal.timeout(240_000) });
  let buf = "", end = null;
  try {
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      buf += chunk;
      for (const l of buf.split("\n").slice(0, -1)) {
        if (!l.startsWith("data: ")) continue;
        const e = JSON.parse(l.slice(6));
        if (offPage(e, app) && !end) { await send(base, "/agent/stop", { run_id }); end = { type: "status", state: "error", text: `stopped: ${e.name} ${JSON.stringify(e.args ?? {}).slice(0, 80)} is off the test page`, off: true }; }
        if (end?.off) continue;
        if ((e.type === "status" && ["done", "stopped", "error"].includes(e.state)) || e.type === "final") end = e;
      }
      buf = buf.slice(buf.lastIndexOf("\n") + 1);
      if (end) break;
    }
  } catch (e) { end ??= { type: "status", state: "error", message: String(e) }; }
  r.body.cancel?.().catch(() => {});
  return end;
}
