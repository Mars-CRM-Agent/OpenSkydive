// Time a run lost to calls that failed and were tried again (no connection, 429, 503): from the start of a
// turn to the start of its last attempt, read from the run's compact trace (bench/speed/events.js).
// Nothing is billed in that time, so counting it as active would make a badly connected model look cheap.
// A request that hung is the same fault without a retry: a first token later than STALL_MS counts as lost time
// beyond the model's median first-token time.
export const STALL_MS = 20000;
export function stallMs(traces) {
  const late = [], all = [];
  for (const trace of traces) {
    let retried = false;
    for (const e of trace ?? []) {
      if (e.k === "status" && e.state === "retrying") retried = true;
      else if (e.k === "turn") {
        if (e.ttft) all.push(e.ttft);
        if (e.ttft > STALL_MS && !retried) late.push(e.ttft);
        retried = false;
      }
    }
  }
  const median = all.sort((a, b) => a - b)[all.length >> 1] ?? 0;
  return late.reduce((sum, t) => sum + t - median, 0);
}

export function outageMs(trace) {
  let lost = 0, retry = null;
  for (const e of trace ?? []) {
    if (e.k === "status" && e.state === "retrying") retry = e.t + (parseFloat(e.msg) || 0) * 1000;
    else if (e.k === "turn") {
      if (retry) lost += Math.max(0, Math.min(retry, e.t) - (e.t - e.ms));
      retry = null;
    }
  }
  return lost;
}
