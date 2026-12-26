import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SPAN_MS, SLACK_MS, appendRecord, humanIdle, readRecord, resolveLastInput, selfInput } from "../src/self-input.js";
import { mac } from "./fake-mac.js";


test("a person who used the Mac just before the test's input still counts from that moment", async () => {
  const m = mac();
  m.input(); // the person
  m.t += 10_000;
  await m.send();
  m.t += 5_000;
  const r = m.human();
  assert.equal(r.raw, 5);
  assert.ok(Math.abs(r.s - 15.1) < 0.01, `s=${r.s}`);
  assert.equal(r.why, "input before own sends");
});

test("a person who uses the Mac right after the test's input counts in full", async () => {
  const m = mac();
  m.t += 600_000;
  await m.send();
  m.t += SLACK_MS + 1;
  m.input(); // the person, just outside the span
  m.t += 3_000;
  const r = m.human();
  assert.equal(r.s, r.raw);
  assert.equal(r.why, "input outside own sends");
});

test("input inside the test's own span cannot be told apart: the blind window is the span plus the slack", async () => {
  const m = mac();
  m.t += 600_000;
  const a = m.t;
  await selfInput("cliclick", async () => { m.t += 50; m.input(); /* the person */ m.t += 50; }, m.opts());
  m.t += 1_000;
  assert.ok(m.human().s > 600);
  const long = [{ v: 2, a, b: a + MAX_SPAN_MS + 1, last: { io: 0, comb: 0 }, off: m.off }];
  const r = m.read();
  assert.equal(humanIdle(r.io, r.at.io, "io", { entries: long, mono: m.mono, wall: m.wall }).why, "no usable own-input record");
});

test("each reading traces back through its own earlier input only", async () => {
  const m = mac();
  m.input();
  m.t += 50_000;
  m.input(["io"]); // posted to one process: io sees it, comb does not
  m.t += 20_000;
  await m.send();
  m.t += 2_000;
  // io: back to the posted event 22.1 s ago; comb: back to its own earlier input 72.1 s ago.
  assert.ok(Math.abs(m.human("io").s - 22.1) < 0.01, `io ${m.human("io").s}`);
  assert.ok(Math.abs(m.human("comb").s - 72.1) < 0.01, `comb ${m.human("comb").s}`);
  const [e] = readRecord(m.file);
  assert.deepEqual(Object.keys(e.last).sort(), ["comb", "io"]);
  assert.notEqual(e.last.io, e.last.comb);
});

test("a chain of sends across processes and consecutive tests leads back to the person's input", async () => {
  const m = mac();
  m.input();
  m.t += 200_000;
  for (let i = 0; i < 5; i++) { await m.send(); m.t += 30_000; }
  assert.equal(readRecord(m.file).length, 5);
  const r = m.human();
  assert.equal(r.hops, 5);
  assert.ok(Math.abs(r.s - (200 + 5 * 30.1)) < 0.01, `s=${r.s}`);
});

test("missing, unreadable or corrupt records keep the plain reading", async () => {
  const m = mac();
  m.t += 60_000; m.input(); m.t += 1_000;
  assert.equal(m.human().why, "no own-input record");
  writeFileSync(m.file, "not json\n{\"v\":2,\"a\":\"x\",\"last\":{}}\n\u0000\u0000\n{broken");
  const r = m.human();
  assert.equal(r.s, r.raw);
  assert.equal(r.why, "no usable own-input record");
  await m.send(); m.t += 1_000;
  appendFileSync(m.file, "{half a line");
  assert.equal(m.human().why, "input before own sends");
});

test("a reading that is missing before a send ends that reading's chain at the plain value", async () => {
  const m = mac();
  m.t += 60_000;
  await selfInput("cliclick", async () => { m.t += 100; m.input(); }, { ...m.opts(), read: () => ({ io: (m.t - m.last.io) / 1000, comb: null, at: { io: m.t, comb: m.t } }) });
  m.t += 2_000;
  assert.ok(m.human("io").s > 60);
  const c = m.human("comb");
  assert.equal(c.s, c.raw);
  assert.equal(c.why, "own send without a reading before it");
  assert.equal(humanIdle(null, m.t, "comb", { entries: [] }).s, null);
});

test("a version 1 line counts for HIDIdleTime only", () => {
  const m = mac();
  writeFileSync(m.file, JSON.stringify({ v: 1, a: 5, b: 6, last: 1, off: 0 }) + "\n");
  assert.deepEqual(readRecord(m.file)[0].last, { io: 1, comb: null });
});

test("a change of the wall clock, a sleep or a reboot drops the record", async () => {
  const m = mac();
  m.input(); m.t += 300_000;
  await m.send(); m.t += 2_000;
  assert.ok(m.human().s > 300);
  m.off += 3_600_000;
  assert.equal(m.human().why, "no usable own-input record");
  m.off -= 3_600_000;
  m.t = 5_000; m.last = { io: 4_000, comb: 4_000 }; // reboot: the monotonic clock started again
  assert.equal(m.human().s, 1);
});

test("selfInput records a span even when the send fails, and when the readings throw", async () => {
  const m = mac();
  m.t += 9_000;
  await assert.rejects(selfInput("system-events", async () => { m.t += 40; throw new Error("osascript"); }, m.opts()), /osascript/);
  await selfInput("cliclick", async () => {}, { ...m.opts(), read: () => { throw new Error("ioreg"); } });
  const [e, f] = readRecord(m.file);
  assert.equal(e.kind, "system-events");
  assert.equal(e.b - e.a, 40);
  assert.deepEqual(e.last, { io: 0, comb: 0 });
  assert.deepEqual(f.last, { io: null, comb: null });
});

test("resolveLastInput gives up on a record that points forward", () => {
  assert.equal(resolveLastInput(100, [{ a: 90, b: 110, last: 105 }]).why, "record out of order");
});

test("two tests writing the record at once never interleave lines", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-self-")), "self-input.jsonl");
  const mod = new URL("../src/self-input.js", import.meta.url).href;
  const writer = (id) => new Promise((ok, fail) => {
    const src = `const { appendRecord } = await import(${JSON.stringify(mod)}); for (let i = 0; i < 300; i++) appendRecord({ v: 2, pid: ${id}, kind: "cliclick", a: i, b: i + 1, last: { io: null, comb: null }, off: 0, pad: "x".repeat(200) }, ${JSON.stringify(file)});`;
    const c = spawn(process.execPath, ["--input-type=module", "-e", src], { stdio: "inherit" });
    c.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`writer ${id} exit ${code}`))));
  });
  await Promise.all([writer(1), writer(2)]);
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 600);
  for (const l of lines) JSON.parse(l);
  assert.equal(readRecord(file).length, 600);
  appendRecord({ v: 2 }, join(file, "not-a-dir", "x")); // an unwritable record is ignored, not thrown
});
