// The trials of one bench run (run.js), in order. Results play at every volume (echo depends on loudness);
// the other sets at the middle one. `at(ms)`: when the user's words start, from the start of the computer's line
// of `ms`; `settle`: how long after them the take has to arrive (a pause of 2 s, Mars Voice waits for quiet).
import { RESULTS, CONFIRMS, BARGE, REPEATS, ASR } from "./cases.js";

const pick = (list, n) => Array.from({ length: n }, (_, i) => list[i % list.length]);

export function trials({ sets, reps, volumes }) {
  const mid = volumes[Math.floor(volumes.length / 2)];
  const out = [];
  let n = 0;
  const add = (t) => out.push({ id: ++n, ...t });
  if (sets.includes("results")) for (const v of volumes) for (const line of pick(RESULTS, reps)) add({ set: "results", volume: v, line });
  if (sets.includes("confirm")) for (const c of pick(CONFIRMS, reps)) add({ set: "confirm", volume: mid, line: c.ask, user: c.reply, at: (ms) => ms + 1000 });
  if (sets.includes("barge")) for (const b of pick(BARGE, reps)) add({ set: "barge", volume: mid, line: b.line, user: b.user, at: (ms) => Math.min(1500, ms * 0.35) });
  if (sets.includes("repeat")) for (const r of pick(REPEATS, reps)) add({ set: "repeat", volume: mid, line: r.line, user: r.user, at: (ms) => ms + 1200 });
  if (sets.includes("asr")) for (const u of pick(ASR, reps)) add({ set: "asr", volume: mid, user: u, at: () => 0 });
  // Sessions are per volume: group the trials of one volume together.
  return [...out.filter((t) => t.volume !== mid), ...out.filter((t) => t.volume === mid)];
}
