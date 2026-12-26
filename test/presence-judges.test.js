import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JUDGE_ENV, JUDGE_FILE, judgeMode, waitUntilIdle } from "../src/presence.js";
import { combinedIdleSeconds, readIdle } from "../src/idle-readings.js";
import { presenceCommand, presenceStats, readGates } from "../src/presence-stats.js";
import { readRecord } from "../src/self-input.js";
import { mac } from "./fake-mac.js";

// The plain rule as main had it before the judges (bc9a71fd src/presence.js), copied verbatim.
async function mainlineWait(minS, { idle, log = (m) => console.error(m), pollMs = 5000, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  if (!(minS > 0)) return 0;
  const t0 = Date.now();
  let told = false;
  for (;;) {
    const s = idle();
    if (s === null || s >= minS) return Date.now() - t0;
    if (!told) { log(`openskydive queue: someone is using this Mac (input ${Math.round(s)} s ago); waiting until it has been idle ${minS} s`); told = true; }
    await sleep(Math.max(pollMs, (minS - s) * 1000));
  }
}

// A seeded generator, so every case is the same on every run.
function rng(seed) { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// One case: a Mac whose io / comb readings follow a script of inputs while the gate sleeps, with
// own-input record lines that would let the self and comb judges pass earlier.
function scenario(seed) {
  const r = rng(seed);
  const m = mac();
  m.t += Math.floor(r() * 400_000);
  const gate = [30, 60, 120, 300][Math.floor(r() * 4)];
  const inputs = []; // ms after the gate starts at which someone (or a program) gives input
  for (let t = 0; t < 900_000; t += Math.floor(r() * 120_000)) if (r() < 0.5) inputs.push({ t, which: r() < 0.5 ? ["io"] : ["io", "comb"] });
  const unreadable = r() < 0.1;
  return { m, gate, inputs, unreadable, ownSends: Math.floor(r() * 4) };
}
async function run(sc, impl) {
  const { m, gate, inputs, unreadable } = sc;
  const t0 = m.t;
  const queue = inputs.map((i) => ({ ...i }));
  const advance = (ms) => { const end = m.t + ms; while (queue.length && t0 + queue[0].t <= end) { const i = queue.shift(); m.t = Math.max(m.t, t0 + i.t); m.input(i.which); } m.t = end; };
  const out = { slept: [], logs: [], reads: 0 };
  const io = () => { out.reads++; return unreadable ? null : (m.t - m.last.io) / 1000; };
  const common = { log: (s) => out.logs.push(s), sleep: async (ms) => { out.slept.push(ms); advance(ms); }, pollMs: 5000 };
  out.ret = impl === "mainline" ? await mainlineWait(gate, { ...common, idle: io })
    : await waitUntilIdle(gate, { ...common, mode: impl, record: () => {}, entries: () => readRecord(m.file), mono: m.mono, wall: m.wall, now: () => Date.now(),
      read: () => { const v = io(); return { io: v, comb: unreadable ? null : (m.t - m.last.comb) / 1000, at: { io: m.t, comb: m.t } }; } });
  out.ret = out.ret >= 0 ? "ok" : out.ret;
  return out;
}

test("with the judge switch off (main), every gate decision matches main before the judges, case by case", async () => {
  let differs = 0, withRecord = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const a = scenario(seed), b = scenario(seed);
    for (const sc of [a, b]) for (let i = 0; i < sc.ownSends; i++) { await sc.m.send(); sc.m.t += 2_000; } // record lines main must ignore
    if (a.ownSends) withRecord++;
    const want = await run(a, "mainline"), got = await run(b, "main");
    assert.deepEqual(got, want, `seed ${seed}`);
    const c = scenario(seed);
    for (let i = 0; i < c.ownSends; i++) { await c.m.send(); c.m.t += 2_000; }
    const lenient = await run(c, "self"); // control: the same record does change the self judge's answers
    if (JSON.stringify(lenient.slept) !== JSON.stringify(want.slept)) differs++;
  }
  assert.ok(withRecord > 100, `cases with own-input lines: ${withRecord}`);
  assert.ok(differs > 20, `cases where the self judge decided otherwise: ${differs}`);
});

test("the judge switch defaults to main and takes only main, self or comb", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-judge-"));
  assert.equal(judgeMode({ env: {}, dir }), "main");
  writeFileSync(join(dir, JUDGE_FILE), "comb\n");
  assert.equal(judgeMode({ env: {}, dir }), "comb");
  assert.equal(judgeMode({ env: { [JUDGE_ENV]: "self" }, dir }), "self");
  assert.equal(judgeMode({ env: { [JUDGE_ENV]: "loose" }, dir }), "main");
});

// One gate on the fake Mac with the deciding judge `mode`; returns the gate log lines.
async function gate(m, minS, mode, { comb = true } = {}) {
  const lines = [];
  await waitUntilIdle(minS, { mode, record: (l) => lines.push(l), log: () => {}, entries: () => readRecord(m.file), mono: m.mono, wall: m.wall, now: () => m.t, pollMs: 5000,
    sleep: async (ms) => { m.t += ms; }, read: () => ({ ...m.read(), ...(comb ? {} : { comb: null }) }) });
  return lines;
}

test("a gate that passes at once still writes a line with both readings and every judge's pass time", async () => {
  const m = mac();
  m.t += 500_000;
  const [g] = await gate(m, 120, "main");
  assert.equal(g.event, "gate");
  assert.equal(g.waited_s, 0);
  assert.deepEqual([g.first.io, g.first.comb], [1500, 1500]);
  for (const k of ["main", "self", "comb"]) assert.equal(g.judges[k].pass_s, 0);
});

test("the gate line shows when the self and comb judges would have passed before main", async () => {
  const m = mac();
  m.t += 100_000; m.input(["io"]); // posted to one process: io only
  m.t += 20_000;
  await m.send(); // the test's own cliclick: both readings
  m.t += 10_000;
  const lines = await gate(m, 60, "main");
  const g = lines.at(-1);
  assert.equal(lines[0].event, "wait_start");
  assert.equal(g.mode, "main");
  // main waits for its own 60 s; self traces back to the posted event 30.1 s before the gate;
  // comb traces back past it to 130.1 s before the gate and passes at once.
  assert.ok(Math.abs(g.judges.main.pass_s - 50) < 0.01, JSON.stringify(g.judges));
  assert.ok(Math.abs(g.judges.self.pass_s - 29.9) < 0.01, JSON.stringify(g.judges));
  assert.equal(g.judges.comb.pass_s, 0);
  assert.deepEqual([g.judges.comb.io, g.judges.comb.comb], [10, 10]);
  // The raw readings and the judges' seconds sit apart in the line.
  assert.deepEqual([g.first.io, g.first.comb], [10, 10]);
  assert.ok(g.first.judges.comb > 130 && g.first.judges.main === 10, JSON.stringify(g.first));
  const s = presenceStats([g]);
  assert.equal(s.judges.comb.earlier, 1);
  assert.equal(s.earlier.find((e) => e.judge === "comb").saved_s, 50);
});

test("a stricter judge is projected, never hidden: comb sees input io does not", async () => {
  const m = mac();
  m.t += 500_000;
  const send = m.t;
  m.last.comb = send - 10_000; // comb saw input 10 s ago that io did not (not expected; logged as is)
  const [g] = await gate(m, 120, "main");
  assert.equal(g.judges.main.pass_s, 0);
  assert.deepEqual(g.judges.comb, { pass_s: 110, projected: true });
  assert.equal(presenceStats([g]).judges.comb.more_min, Math.round(110 / 60 * 10) / 10);
});

test("the deciding judge can be self or comb; comb falls back to self when its reading is missing", async () => {
  const mk = () => { const m = mac(); m.t += 100_000; m.input(["io"]); m.t += 20_000; return m; };
  let m = mk(); await m.send(); m.t += 10_000;
  assert.equal((await gate(m, 60, "comb")).at(-1).waited_s, 0);
  m = mk(); await m.send(); m.t += 10_000;
  assert.ok(Math.abs((await gate(m, 60, "self")).at(-1).waited_s - 29.9) < 0.01);
  m = mk(); await m.send(); m.t += 10_000;
  const g = (await gate(m, 60, "comb", { comb: false })).at(-1);
  assert.ok(Math.abs(g.waited_s - 29.9) < 0.01, `waited ${g.waited_s}`);
  assert.equal(g.judges.comb.pass_s, null);
});

test("the combined reading is null off macOS, on failure or timeout, and parsed otherwise", async () => {
  assert.equal(await combinedIdleSeconds({ os: "linux", jxa: () => assert.fail("read off macOS") }), null);
  assert.equal(await combinedIdleSeconds({ os: "darwin", jxa: async () => { throw new Error("osascript: timed out"); } }), null);
  assert.equal(await combinedIdleSeconds({ os: "darwin", jxa: async () => "NaN" }), null);
  let seen;
  assert.equal(await combinedIdleSeconds({ os: "darwin", jxa: async (src, argv, o) => { seen = [/CGEventSourceSecondsSinceLastEventType\(0, /.test(src), o.timeout]; return "12.34567"; } }), 12.346);
  assert.deepEqual(seen, [true, 3000]);
  const r = await readIdle({ io: () => 5, comb: async () => null, mono: (() => { let t = 0; return () => (t += 10); })() });
  assert.deepEqual(r, { io: 5, comb: null, at: { io: 15, comb: 25 } });
});

test("presence stats sums minutes per judge and lists every earlier pass with its readings", () => {
  const line = (main, self, comb, extra = {}) => JSON.stringify({ event: "gate", at: "2026-12-26T00:00:00Z", mode: "main", gate_s: 120, label: "t", judges: { main: { pass_s: main }, self: { pass_s: self, io: 3, comb: 90 }, comb: { pass_s: comb, io: 3, comb: 90 } }, ...extra });
  const text = [line(100, 40, 0), line(0, 0, 30, { at: "2026-12-27T00:00:00Z" }), "junk", JSON.stringify({ event: "wait_start" })].join("\n");
  const s = presenceStats(readGates(text));
  assert.equal(s.gates, 2);
  assert.equal(s.waited_main, 1);
  assert.deepEqual(s.judges.self, { known: 2, less_min: 1, more_min: 0, earlier: 1, later: 0 });
  assert.deepEqual(s.judges.comb, { known: 2, less_min: 1.7, more_min: 0.5, earlier: 1, later: 1 });
  assert.deepEqual(s.earlier.map((e) => [e.judge, e.saved_s, e.io, e.comb]), [["self", 60, 3, 90], ["comb", 100, 3, 90]]);
  assert.equal(readGates(text, { since: "2026-12-26T12:00:00Z" }).length, 1);
  const out = [];
  assert.equal(presenceCommand(["stats", "--file", "x"], { out: (l) => out.push(l), read: () => text }), 0);
  assert.match(out[0], /gates: 2 \(waited by main: 1\)/);
  assert.match(out.join("\n"), /comb: 2 gates read; 1.7 min less than main, 0.5 min more; earlier than main 1, later 1/);
  assert.equal(presenceCommand(["stats", "--file", "x"], { out: () => {}, read: () => { throw new Error("ENOENT"); } }), 1);
  assert.equal(presenceCommand([], { out: () => {} }), 2);
});
