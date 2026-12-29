// Event-loop stall probe, on only with OPENSKYDIVE_VOICE_TRACE=1 (the Windows app's voice timing trace sets it).
// A stalled loop holds every socket read: the app's audio waits in the kernel buffer and the Mars Voice relay
// (voice/mars-relay.js) sees "no audio" for the stall. The probe ticks every 100 ms; a tick later than STALL_MS
// logs the stall and, from an in-process sampling profile (node:inspector), the functions that ran during it.
import { Session } from "node:inspector";

const TICK_MS = 100;
const STALL_MS = 400;

/**
 * The top `n` functions by samples inside [from, to] of a V8 CPU profile, plus the hottest stack. `base` maps the
 * profile clock (µs) to the caller's clock (ms): a sample at profile time p is at p / 1000 - base.
 */
export function hottest(profile, from, to, base = 0, n = 5) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const parent = new Map();
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const name = (x) => `${x.callFrame.functionName || "(anonymous)"} ${x.callFrame.url.split(/[\\/]/).pop()}:${x.callFrame.lineNumber + 1}`;
  const self = new Map(), leaf = new Map();
  let p = profile.startTime, total = 0;
  profile.samples.forEach((id, i) => {
    p += profile.timeDeltas[i] ?? 0;
    const at = p / 1000 - base;
    if (at < from || at > to) return;
    total += 1;
    const x = byId.get(id);
    self.set(name(x), (self.get(name(x)) ?? 0) + 1);
    leaf.set(id, (leaf.get(id) ?? 0) + 1);
  });
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`);
  const hot = [...leaf].sort((a, b) => b[1] - a[1])[0]?.[0];
  const stack = [];
  for (let id = hot; id != null && stack.length < 12; id = parent.get(id)) {
    const x = byId.get(id);
    if (x.callFrame.functionName !== "(root)") stack.push(name(x));
  }
  return { total, top, stack };
}

export function startLoopProbe(log, { env = process.env } = {}) {
  if (env.OPENSKYDIVE_VOICE_TRACE !== "1") return null;
  const session = new Session();
  session.connect();
  const post = (m, p = {}) => new Promise((ok, no) => session.post(m, p, (e, r) => (e ? no(e) : ok(r))));
  let busy = false;
  const begin = () => post("Profiler.enable").then(() => post("Profiler.setSamplingInterval", { interval: 1000 })).then(() => post("Profiler.start"));
  begin().catch((e) => log(`loop: profiler off: ${e.message}`));
  let last = performance.now(), ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now(), late = now - last - TICK_MS;
    last = now;
    if (late < STALL_MS) {
      // Keep the profile short: start it again every 30 s, so it holds only the recent samples.
      if (++ticks % 300 === 0 && !busy) post("Profiler.stop").then(() => post("Profiler.start")).catch(() => {});
      return;
    }
    const from = now - late - TICK_MS, to = now;
    log(`loop: stalled ${Math.round(late)} ms`);
    if (busy) return;
    busy = true;
    post("Profiler.stop").then(({ profile }) => {
      // The profile clock (µs, its own origin) ends at the stop, a moment ago on performance.now().
      const h = hottest(profile, from, to, profile.endTime / 1000 - performance.now());
      log(`loop: stall ${Math.round(late)} ms, ${h.total} samples: ${h.top.join("; ")}`);
      if (h.stack.length) log(`loop: hottest stack: ${h.stack.join(" < ")}`);
    }).catch((e) => log(`loop: profile failed: ${e.message}`))
      .finally(() => { busy = false; post("Profiler.start").catch(() => {}); });
  }, TICK_MS);
  timer.unref?.();
  return { stop: () => { clearInterval(timer); session.disconnect(); } };
}
