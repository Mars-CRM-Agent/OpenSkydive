// Frame prefetch (src/agent/prefetch.js): a sampled frame is served only when settled, fresh and taken
// well after the act; a cancelled act serves nothing; an unchanged frame is not uploaded again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FramePrefetch, prefetchFor, prefetchOn } from "../src/agent/prefetch.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { record } from "../src/agent/record.js";
import { Thread } from "../src/agent/thread.js";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";

// A manual clock: timers fire only when advance() passes their time; promises settle in between.
function clock() {
  let t = 1000; const q = [];
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  return {
    now: () => t,
    timers: { setTimeout: (fn, ms) => { const h = { at: t + ms, fn, off: false }; q.push(h); return h; }, clearTimeout: (h) => { if (h) h.off = true; } },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        await flush();
        const next = q.filter((h) => !h.off && h.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        next.off = true; t = next.at; next.fn();
      }
      t = end; await flush();
    },
    flush,
  };
}

// An executor whose frame op returns the next picture of `pictures` (the last one repeats).
function helper(pictures) {
  const x = { concurrent: true, ops: 0, frames: 0, resets: [], sizes: new Map(), blanks: new Map(), scales: new Map(), windows: new Map() };
  x.op = async (op, args) => {
    assert.equal(op, "frame");
    const p = pictures[Math.min(x.ops++, pictures.length - 1)];
    return { png: Buffer.from(p).toString("base64"), width: args.max_width ?? 800, height: 600, window: { id: 7 } };
  };
  x.frame = async () => { x.frames++; return Buffer.from("fresh"); };
  x.reset = async (app) => { x.resets.push(app); };
  return x;
}
const OPTS = { maxWidth: 1280, format: "jpeg" };
const make = (x, c, o = {}) => new FramePrefetch(x, o, { now: c.now, timers: c.timers });

test("off by default; on through config agent.prefetchFrames or the environment", () => {
  assert.equal(prefetchOn({}, {}), false);
  assert.equal(prefetchOn({ prefetchFrames: true }, {}), true);
  assert.equal(prefetchOn({}, { OPENSKYDIVE_PREFETCH_FRAMES: "1" }), true);
  assert.equal(prefetchFor(false, { engine: { x: helper(["a"]) } }), null);
  assert.equal(prefetchFor(true, { engine: { x: { concurrent: false, op() {} } } }), null, "an executor without concurrent frames gets none");
});

test("a settled, fresh frame taken well after the act is served, and only then moves the click size", async () => {
  const c = clock(), x = helper(["a", "b", "c", "c"]), pf = make(x, c);
  pf.arm("Safari", OPTS);
  await c.advance(1100); // samples at 250, 500, 750, 1000 ms: the last two match
  assert.equal(x.sizes.size, 0, "samples never move lastSize");
  const png = await pf.take("Safari", OPTS);
  assert.equal(String(png), "c");
  assert.deepEqual(x.sizes.get("Safari"), { width: 1280, height: 600 });
  assert.equal(pf.stats.served, 1);
});

test("stale frames are never served: moving content, too early, too old, other options or app", async () => {
  // Animation or video: no two samples alike.
  let c = clock(), pf = make(helper(["1", "2", "3", "4", "5", "6"]), c);
  pf.arm("QuickTime Player", OPTS); await c.advance(1100);
  assert.equal(await pf.take("QuickTime Player", OPTS), null); assert.equal(pf.stats.unsettled, 1);
  // Settled at once, but the newest sample began before minAfterMs (a page may start loading late).
  c = clock(); pf = make(helper(["a"]), c, { minAfterMs: 1000 });
  pf.arm("Safari", OPTS); await c.advance(800);
  assert.equal(await pf.take("Safari", OPTS), null); assert.equal(pf.stats.early, 1);
  // The sampling budget ran out long ago: the newest sample is older than maxAgeMs.
  c = clock(); pf = make(helper(["a"]), c);
  pf.arm("Safari", OPTS); await c.advance(10000);
  assert.equal(await pf.take("Safari", OPTS), null); assert.equal(pf.stats.stale, 1);
  assert.ok(pf.stats.samples <= pf.maxSamples, "sampling stops at its budget");
  // Another size or format, another app: fresh.
  c = clock(); pf = make(helper(["a"]), c);
  pf.arm("Safari", OPTS); await c.advance(1100);
  assert.equal(await pf.take("Safari", {}), null);
  assert.equal(await pf.take("Notes", OPTS), null);
  assert.equal(pf.stats.fresh, 2);
});

test("a frame that changes after settling is not served: the newest two samples must match", async () => {
  const c = clock(), pf = make(helper(["a", "a", "a", "b"]), c); // a late load lands at the 4th sample
  pf.arm("Safari", OPTS); await c.advance(1100);
  assert.equal(await pf.take("Safari", OPTS), null);
});

test("a cancelled act (steer, stop, another call) drops samples, even one in flight, and stops sampling", async () => {
  const c = clock(), x = helper(["a"]);
  let release; x.op = async () => { x.ops++; await new Promise((r) => { release = r; }); return { png: Buffer.from("a").toString("base64"), width: 10, height: 10 }; };
  const pf = make(x, c);
  pf.arm("Safari", OPTS); await c.advance(260);
  assert.equal(x.ops, 1);
  pf.drop(); release(); await c.advance(2000);
  assert.equal(x.ops, 1, "no sample after the drop");
  assert.equal(await pf.take("Safari", OPTS), null);
  pf.arm("Safari", OPTS); await c.advance(260); const ops = x.ops;
  const stopping = pf.stop(); release(); await stopping; await c.advance(2000);
  assert.equal(x.ops, ops, "no sample after stop");
  assert.deepEqual(x.resets, ["Safari"], "stop resets the sampled app in the helper");
  pf.arm("Safari", OPTS); assert.equal(x.ops, ops, "a stopped prefetch never samples again");
});

test("chained calls of one turn: the next call drops the arm before any capture runs", async () => {
  const c = clock(), x = helper(["a"]), pf = make(x, c);
  pf.arm("Mail", OPTS); await c.advance(100); pf.drop(); await c.advance(2000);
  assert.equal(x.ops, 0, "no capture overlaps the next input");
});

test("an unchanged frame is skipped only when it equals the newest screenshot of the same app", () => {
  const pf = make(helper(["a"]), clock());
  assert.equal(pf.unchanged("Safari", Buffer.from("x")), false);
  assert.equal(pf.unchanged("Safari", Buffer.from("x")), true);
  assert.equal(pf.unchanged("Notes", Buffer.from("x")), false, "another app's picture is not the same screenshot");
  pf.sentOther();
  assert.equal(pf.unchanged("Notes", Buffer.from("x")), false, "another screenshot went to the model in between");
  assert.equal(pf.unchanged("Notes", Buffer.from("y")), false);
  assert.equal(pf.stats.unchanged, 1);
});

test("record() does not upload an unsent image; the result still carries it for the answer check", () => {
  const t = new Thread(), call = tc("o", "observe", { app: "Safari", screenshot: true });
  record(t, "", [{ call, app: "Safari", text: "ok", state: "s", image: Buffer.from("x"), unsent: true }], new Map(), "r");
  assert.equal(t.log.filter((m) => Array.isArray(m.content)).length, 0);
});

test("in a run: act, then two observes of an unchanged window; the second picture is not uploaded", async () => {
  const fx = new FakeExecutor();
  Object.assign(fx, { concurrent: true, ops: 0, sizes: new Map(), blanks: new Map(), scales: new Map(), windows: new Map() });
  fx.op = async () => { fx.ops++; return { png: Buffer.from("settled").toString("base64"), width: 460, height: 816 }; };
  fx.frame = async () => Buffer.from("settled");
  fx.reset = async () => {};
  const rt = { run: (fn) => fn(), engine: new Engine(fx, null, { pollMs: 20 }), log() {} };
  const brain = new ScriptBrain([
    { calls: [tc("k", "press_key", { app: "Calculator", key: "Escape" })] },
    async () => { await new Promise((r) => setTimeout(r, 600)); return { calls: [tc("o1", "observe", { app: "Calculator", screenshot: true })] }; },
    { calls: [tc("o2", "observe", { app: "Calculator", screenshot: true })] },
    { text: "It shows 0." },
  ]);
  const run = new AgentRun({ id: "r", instruction: "Clear the calculator.", brain, rt, emit: () => {}, verify: false });
  run.prefetchOn = true;
  const r = await run.start();
  assert.equal(r.ok, true);
  const shots = brain.requests.at(-1).messages.filter((m) => Array.isArray(m.content));
  assert.equal(shots.length, 1, "one picture uploaded for two identical observes");
  assert.ok(brain.requests.at(-1).messages.some((m) => m.role === "tool" && /Screenshot unchanged/.test(m.content)));
  assert.ok(r.prefetch.armed >= 1 && r.prefetch.unchanged === 1);
  assert.ok(fx.ops >= 1, "the window was sampled after the act");
});
