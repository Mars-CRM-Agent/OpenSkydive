import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SPAN_MS, SLACK_MS, appendRecord, humanIdle, readRecord, resolveLastInput, selfInput } from "../src/self-input.js";
import { waitUntilIdle } from "../src/presence.js";

// A fake Mac: a monotonic clock in ms, a wall clock OFF ms ahead of it, and the last HID input.
function mac() {
  const m = { t: 1_000_000, off: 1_700_000_000_000, last: 0 };
  m.mono = () => m.t;
  m.wall = () => m.t + m.off;
  m.idle = () => (m.t - m.last) / 1000;
  m.input = () => { m.last = m.t; };
  m.file = join(mkdtempSync(join(tmpdir(), "osd-self-")), "self-input.jsonl");
  m.opts = () => ({ idle: m.idle, mono: m.mono, wall: m.wall, file: m.file });
  // A test's send: synthetic input at the end of a span of ms milliseconds.
  m.send = (ms = 100) => selfInput("cliclick", async () => { m.t += ms; m.input(); }, m.opts());
  return m;
}

test("a person who used the Mac just before the test's input still counts from that moment", async () => {
  const m = mac();
  m.input(); // the person
  m.t += 10_000;
  await m.send();
  m.t += 5_000;
  const r = humanIdle(m.opts());
  assert.equal(r.raw, 5);
  assert.ok(Math.abs(r.s - 15.1) < 0.01, `s=${r.s}`);
  assert.equal(r.why, "input before own sends");
  // With a 120 s gate it still waits, and the wait is the person's, not the full gate after the send.
  const logs = [];
  await waitUntilIdle(120, { idle: () => humanIdle(m.opts()), log: () => {}, record: (l) => logs.push(l), sleep: async (ms) => { m.t += ms; }, now: m.wall });
  assert.equal(logs[0].event, "wait_start");
  assert.ok(Math.abs(logs[1].waited_s - (120 - 15.1)) < 0.01, `waited ${logs[1].waited_s}`);
});

test("a person who uses the Mac right after the test's input counts in full", async () => {
  const m = mac();
  m.t += 600_000;
  await m.send();
  m.t += SLACK_MS + 1;
  m.input(); // the person, just outside the span
  m.t += 3_000;
  const r = humanIdle(m.opts());
  assert.equal(r.s, r.raw);
  assert.equal(r.why, "input outside own sends");
});

test("input inside the test's own span cannot be told apart: the blind window is the span plus the slack", async () => {
  const m = mac();
  m.t += 600_000;
  const a = m.t;
  await selfInput("cliclick", async () => { m.t += 50; m.input(); /* the person */ m.t += 50; }, m.opts());
  m.t += 1_000;
  // Taken for the test's own input (the limit stated in src/self-input.js) ...
  assert.ok(humanIdle(m.opts()).s > 600);
  // ... but never beyond the span: a span longer than MAX_SPAN_MS is not trusted at all.
  const spans = [{ a, b: a + MAX_SPAN_MS + 1, last: 0 }];
  assert.equal(humanIdle({ ...m.opts(), read: () => spans.map((s) => ({ v: 1, ...s, off: m.off })) }).why, "no usable own-input record");
});

test("a chain of sends across processes and consecutive tests leads back to the person's input", async () => {
  const m = mac();
  m.input(); // the person
  m.t += 200_000;
  for (let i = 0; i < 5; i++) { await m.send(); m.t += 30_000; } // five tests, each its own process
  const lines = readRecord(m.file);
  assert.equal(lines.length, 5);
  const r = humanIdle(m.opts());
  assert.equal(r.hops, 5);
  assert.ok(Math.abs(r.s - (200 + 5 * 30.1)) < 0.01, `s=${r.s}`);
});

test("missing, unreadable or corrupt records keep the plain idle time", async () => {
  const m = mac();
  m.t += 60_000; m.input(); m.t += 1_000;
  assert.equal(humanIdle(m.opts()).why, "no own-input record");
  writeFileSync(m.file, "not json\n{\"v\":1,\"a\":\"x\"}\n\u0000\u0000\n{broken");
  const r = humanIdle(m.opts());
  assert.equal(r.s, r.raw);
  assert.equal(r.why, "no usable own-input record");
  assert.equal(humanIdle({ ...m.opts(), read: () => { throw new Error("EACCES"); } }).why, "no own-input record");
  // A good line after garbage still counts; garbage is skipped.
  await m.send(); m.t += 1_000;
  appendFileSync(m.file, "{half a line");
  assert.equal(humanIdle(m.opts()).why, "input before own sends");
});

test("a send whose earlier input could not be read ends the chain at the plain idle time", async () => {
  const m = mac();
  m.t += 60_000;
  await selfInput("cliclick", async () => { m.t += 100; m.input(); }, { ...m.opts(), idle: () => null });
  m.t += 2_000;
  const r = humanIdle(m.opts());
  assert.equal(r.s, r.raw);
  assert.equal(r.why, "own send without a reading before it");
});

test("a change of the wall clock, a sleep or a reboot drops the record", async () => {
  const m = mac();
  m.input(); m.t += 300_000;
  await m.send(); m.t += 2_000;
  assert.ok(humanIdle(m.opts()).s > 300);
  m.off += 3_600_000; // the wall clock jumped an hour
  assert.equal(humanIdle(m.opts()).why, "no usable own-input record");
  m.off -= 3_600_000;
  m.t = 5_000; m.last = 4_000; // reboot: the monotonic clock started again
  assert.equal(humanIdle(m.opts()).s, 1);
});

test("selfInput records a span even when the send fails", async () => {
  const m = mac();
  m.t += 9_000;
  await assert.rejects(selfInput("system-events", async () => { m.t += 40; throw new Error("osascript"); }, m.opts()), /osascript/);
  const [e] = readRecord(m.file);
  assert.equal(e.kind, "system-events");
  assert.equal(e.b - e.a, 40);
  assert.equal(e.last, 0);
});

test("resolveLastInput gives up on a record that points forward", () => {
  assert.equal(resolveLastInput(100, [{ a: 90, b: 110, last: 105 }]).why, "record out of order");
});

test("two tests writing the record at once never interleave lines", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-self-")), "self-input.jsonl");
  const mod = new URL("../src/self-input.js", import.meta.url).href;
  const writer = (id) => new Promise((ok, fail) => {
    const src = `const { appendRecord } = await import(${JSON.stringify(mod)}); for (let i = 0; i < 300; i++) appendRecord({ v: 1, pid: ${id}, kind: "cliclick", a: i, b: i + 1, last: null, off: 0, pad: "x".repeat(200) }, ${JSON.stringify(file)});`;
    const c = spawn(process.execPath, ["--input-type=module", "-e", src], { stdio: "inherit" });
    c.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`writer ${id} exit ${code}`))));
  });
  await Promise.all([writer(1), writer(2)]);
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 600);
  for (const l of lines) JSON.parse(l);
  assert.equal(readRecord(file).length, 600);
  appendRecord({ v: 1 }, join(file, "not-a-dir", "x")); // an unwritable record is ignored, not thrown
});
