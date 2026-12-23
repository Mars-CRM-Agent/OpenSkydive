// Frame prefetch (off by default: config agent.prefetchFrames, or OPENSKYDIVE_PREFETCH_FRAMES=1).
// After an act on an app ends, the run keeps sampling that app's window while the model thinks, so
// the next observe can take a frame that is already there instead of capturing on its critical path.
//
// Correctness before speed. A sampled frame is served only when all of these hold:
//   - sampling started after the act ended, and no tool call other than observe has started since
//     (every other call, a steer and stop() drop all samples: open_app, window switches, native tools);
//   - the newest sample began at least minAfterMs after the act ended (an effect that starts late,
//     such as a page that begins loading a moment after the click, is not missed);
//   - the newest two samples are byte-identical (the window settled: no load, animation, video or
//     scroll still moving), and the newest one began at most maxAgeMs ago;
//   - it was taken with the same frame options (width, format) the observe asks for.
// Otherwise the observe takes a fresh frame, as without prefetch. Samples use the helper's frame op
// directly, so they never move the frame size that pixel clicks map through (native.js lastSize):
// that changes only when a sample is served, as a fresh capture would change it.
// Bounded: one app per run is sampled (the newest one acted on), one capture in flight, at most
// budgetMs of sampling per act (maxSamples captures; long enough for a model turn, whose time to first
// token is 2-3.5 s), two frames held. stop() ends it and resets the sampled apps in the helper, like
// the live video pump (video.js).
// Unchanged frames: a frame byte-identical to the newest screenshot the model was sent (same app,
// nothing sent since) is not uploaded again; the observe says the earlier one is still exact.
import { createHash } from "node:crypto";

export const PREFETCH_DEFAULTS = { intervalMs: 250, budgetMs: 6000, maxAgeMs: 400, minAfterMs: 500 };
const key = (buf) => createHash("sha1").update(buf).digest("hex");
const same = (a = {}, b = {}) => (a.maxWidth ?? 0) === (b.maxWidth ?? 0) && (a.format ?? "png") === (b.format ?? "png") && (a.quality ?? null) === (b.quality ?? null);

export const UNCHANGED_SHOT = (app) => `Screenshot unchanged: the newest screenshot of ${app} above still shows its window exactly, so it is not sent again.`;

export function prefetchOn(settings, env = process.env) {
  return settings?.prefetchFrames === true || env.OPENSKYDIVE_PREFETCH_FRAMES === "1";
}

export class FramePrefetch {
  // x: the executor (needs op("frame") and concurrent requests per app, the native helpers).
  constructor(x, { intervalMs, budgetMs, maxAgeMs, minAfterMs } = {}, { now = Date.now, timers = globalThis, log = () => {} } = {}) {
    Object.assign(this, { x, now, timers, log, intervalMs: intervalMs ?? PREFETCH_DEFAULTS.intervalMs, budgetMs: budgetMs ?? PREFETCH_DEFAULTS.budgetMs, maxAgeMs: maxAgeMs ?? PREFETCH_DEFAULTS.maxAgeMs, minAfterMs: minAfterMs ?? PREFETCH_DEFAULTS.minAfterMs });
    this.maxSamples = Math.ceil(this.budgetMs / this.intervalMs) + 1;
    this.gen = 0; this.cur = null; this.apps = new Set(); this.stopped = false; this.sent = null;
    this.stats = { armed: 0, samples: 0, served: 0, fresh: 0, unsettled: 0, stale: 0, early: 0, unchanged: 0, sample_ms: 0, peak_bytes: 0 };
  }

  // The act on `app` ended: sample its window with frame options `opts` until budget, drop or stop.
  arm(app, opts = {}) {
    if (this.stopped || !app) return;
    this.drop();
    const gen = this.gen, t0 = this.now();
    this.cur = { gen, app, opts, t0, last: null, prev: null, n: 0, inflight: null, timer: null };
    this.apps.add(app); this.stats.armed++;
    // The first sample waits one interval: calls of one turn run back to back, and the next one drops
    // this arm before its capture could overlap that call's input (a frame before minAfterMs is never served).
    this.cur.timer = this.timers.setTimeout(() => this.tick(this.cur), this.intervalMs); this.cur.timer.unref?.();
  }

  // Anything that may change a window (another tool call, steer, stop): forget every sample.
  drop() {
    this.gen++;
    if (this.cur?.timer) this.timers.clearTimeout(this.cur.timer);
    this.cur = null;
  }

  tick(c) {
    if (c.gen !== this.gen || c.n >= this.maxSamples || this.now() - c.t0 > this.budgetMs) return;
    c.n++;
    const started = this.now();
    c.inflight = this.sample(c.app, c.opts).then((s) => {
      if (c.gen !== this.gen || !s) return;
      this.stats.samples++; this.stats.sample_ms += this.now() - started;
      c.prev = c.last; c.last = { ...s, started };
      this.stats.peak_bytes = Math.max(this.stats.peak_bytes, s.png.length + (c.prev?.png.length ?? 0));
    }, (e) => { if (c.gen === this.gen) { this.log(`prefetch: frame of ${c.app} failed: ${e.message}`); c.n = this.maxSamples; } })
      .finally(() => {
        c.inflight = null;
        if (c.gen === this.gen) { c.timer = this.timers.setTimeout(() => this.tick(c), Math.max(0, this.intervalMs - (this.now() - started))); c.timer.unref?.(); }
      });
  }

  async sample(app, { maxWidth, format, quality } = {}) {
    const r = await this.x.op("frame", { app, ...(maxWidth && { max_width: maxWidth }), ...(format && { format }), ...(quality != null && { quality }) });
    if (!r?.png || (maxWidth && r.width > maxWidth)) return null; // a helper without max_width: leave it to a fresh capture
    const png = Buffer.from(r.png, "base64");
    return { png, key: key(png), meta: r };
  }

  // A settled frame of `app` taken with `opts`, or null (take a fresh one). Waits for a capture in
  // flight, which began after the act ended, so it is never older than the newest sample.
  async take(app, opts = {}) {
    const c = this.cur;
    if (!c || c.app !== app || !same(c.opts, opts)) { this.stats.fresh++; return null; }
    if (c.inflight) await c.inflight;
    if (c.gen !== this.gen) { this.stats.fresh++; return null; }
    const { last, prev } = c;
    if (!last || !prev || last.key !== prev.key) { this.stats.unsettled++; return null; }
    if (last.started - c.t0 < this.minAfterMs) { this.stats.early++; return null; }
    if (this.now() - last.started > this.maxAgeMs) { this.stats.stale++; return null; }
    this.serve(app, last.meta);
    this.stats.served++;
    return last.png;
  }

  // What a fresh capture records (native.js capture), so pixel clicks map to the frame the model sees.
  serve(app, r) {
    const x = this.x;
    x.blanks?.set(app, r.blank === true);
    if (r.width && r.height) x.sizes?.set(app, { width: r.width, height: r.height });
    if (r.scale) x.scales?.set(app, r.scale);
    if (r.window) x.windows?.set(app, r.window);
  }

  // The executor an observe reads through: frame() serves a settled sample when there is one.
  reader() {
    const x = this.x;
    return new Proxy(x, {
      get: (t, k) => (k === "frame" ? async (app, opts) => (await this.take(app, opts ?? {})) ?? t.frame(app, opts) : (typeof t[k] === "function" ? t[k].bind(t) : t[k])),
    });
  }

  // The image to send for an observe of `app`: null when it equals the newest screenshot sent.
  // `raw` is the frame as captured (before fitting), compared by content.
  unchanged(app, raw) {
    if (!raw) return false;
    const k = key(raw), was = this.sent;
    this.sent = { app, key: k };
    if (was && was.app === app && was.key === k) { this.stats.unchanged++; return true; }
    return false;
  }

  // Another screenshot went to the model (act result, a check look on another app): it is the newest now.
  sentOther() { this.sent = null; }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    const inflight = this.cur?.inflight;
    this.drop();
    await inflight?.catch(() => {});
    for (const app of this.apps) await this.x.reset?.(app).catch?.(() => {});
    this.apps.clear();
  }
}

// The prefetcher for a run, or null: switched on, on an executor that captures frames alongside
// other requests to the same app (both native helpers).
export function prefetchFor(on, rt, opts) {
  const x = rt?.engine?.x;
  if (!on || !x?.concurrent || typeof x.op !== "function") return null;
  return new FramePrefetch(x, opts, { log: (m) => rt.log?.(m) });
}
