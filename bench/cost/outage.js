// Time a run lost to calls that failed and were tried again (no connection, 429, 503): from the start of a
// turn to the start of its last attempt, read from the run's compact trace (bench/speed/events.js).
// Nothing is billed in that time, so counting it as active would make a badly connected model look cheap.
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
