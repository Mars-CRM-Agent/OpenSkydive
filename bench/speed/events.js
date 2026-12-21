// The event log of one agent run, read back from the service after the run ended
// (GET /events?run_id= replays the kept events of that run). Used by bench/cost/once.js to keep a
// compact time trace on each row, so bench/speed/split.js can split the run's wall time.
export async function runEvents(base, runId, { idleMs = 800, capMs = 5000 } = {}) {
  const ctl = new AbortController();
  const cap = setTimeout(() => ctl.abort(), capMs);
  const out = [];
  try {
    const res = await fetch(`${base}/events?run_id=${encodeURIComponent(runId)}&after=0`, { signal: ctl.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", idle = null;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), idleMs); };
    arm();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split("\n").find((l) => l.startsWith("data: "));
        if (data) { try { out.push(JSON.parse(data.slice(6))); } catch { /* a partial line */ } }
      }
      arm();
    }
  } catch { /* aborted at idle or cap: the log is what arrived */ } finally { clearTimeout(cap); }
  return out;
}

// The events the time split needs, without texts: turns, tool ends, retries, the final.
export function compactTrace(events) {
  const keep = [];
  for (const e of events) {
    if (e.type === "turn") keep.push({ k: "turn", t: e.t, n: e.n, ms: e.ms, ttft: e.first_token_ms, sent: e.sent_ms ?? null, bytes: e.bytes ?? null, input: e.input ?? null, calls: e.tool_calls?.length ?? 0, int: e.interrupted || undefined });
    else if (e.type === "tool" && e.state === "started") keep.push({ k: "tool0", t: e.t, name: e.name });
    else if (e.type === "tool") keep.push({ k: "tool", t: e.t, name: e.name, ok: e.state === "done", ms: e.ms, timing: e.timing });
    else if (e.type === "status" && /retrying|switching|verifying|wrapping/.test(`${e.state} ${e.message ?? ""}`)) keep.push({ k: "status", t: e.t, state: e.state, msg: e.message });
    else if (e.type === "status" && e.state === "planning" && !e.message) keep.push({ k: "start", t: e.t });
    else if (e.type === "verdict") keep.push({ k: "verdict", t: e.t, done: e.done ?? null, err: e.error ? true : undefined });
    else if (e.type === "final") keep.push({ k: "final", t: e.t, ms: e.ms, ok: e.ok });
  }
  return keep;
}
