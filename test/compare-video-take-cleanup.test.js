// The end of a comparison take (bench/compare-video/lib/take-cleanup.js, recorder.js): the test machine is restored
// before the recording is transcoded, on a normal end and on a take stopped by a signal alike. Fakes stand in for
// the tool, the scenario, the recorder and the clean frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onInterrupt, takeCleanup } from "../bench/compare-video/lib/take-cleanup.js";
import { Recorder } from "../bench/compare-video/lib/recorder.js";

const tick = (ms) => new Promise((ok) => setTimeout(ok, ms));

function fakes({ running = true, transcodeFails = false, restoreMs = 0 } = {}) {
  const order = [];
  const rec = {
    end: async () => { order.push("end capture"); },
    complete: async () => { order.push("transcode"); if (transcodeFails) throw new Error("recorder: no video"); return { startWall: 1, frames: 30 }; },
  };
  const live = { running, rec, undo: "undo", state: { hidden: [] }, done: false, fill: (r) => { row.frames = r.frames; } };
  const row = {};
  const cleanup = takeCleanup({
    live, row,
    tool: { stop: async () => order.push("stop tool"), disarm: async () => order.push("disarm") },
    scenario: { reset: async () => order.push("reset") },
    unsilence: async () => order.push("unsilence"),
    restore: async () => { order.push("restore"); await tick(restoreMs); order.push("restored"); return []; },
    done: () => order.push("done"),
  });
  return { order, row, cleanup };
}

test("take cleanup: the device and screen are restored before the transcode", async () => {
  const { order, row, cleanup } = fakes();
  await cleanup();
  assert.deepEqual(order, ["stop tool", "end capture", "reset", "disarm", "unsilence", "restore", "restored", "transcode", "done"]);
  assert.equal(row.frames, 30);
  await cleanup(); // a second signal does not run it twice
  assert.equal(order.filter((s) => s === "transcode").length, 1);
});

test("take cleanup: a failed transcode fails the take after the restore", async () => {
  const { order, row, cleanup } = fakes({ running: false, transcodeFails: true });
  await cleanup();
  assert.deepEqual(order, ["end capture", "reset", "disarm", "unsilence", "restore", "restored", "transcode", "done"]);
  assert.equal(row.error, "recorder: no video");
});

test("take cleanup: a second call during the restore waits for the same end", async () => {
  const { order, cleanup } = fakes({ restoreMs: 300 });
  const first = cleanup();
  while (!order.includes("restore")) await tick(5);
  const second = cleanup();
  assert.equal(second, first, "the same promise");
  await second;
  assert.ok(order.includes("restored") && order.includes("transcode"), order.join(","));
  assert.equal(order.filter((s) => s === "restore").length, 1);
});

test("take cleanup: a signal during the normal end exits only after the restore, and the take stays interrupted", async () => {
  const { order, row, cleanup } = fakes({ restoreMs: 300 });
  const live = { interrupted: null };
  // The fakes' cleanup reads its own live; onInterrupt only needs the flag and the row.
  let exited = null;
  const handler = onInterrupt({ live, row, cleanup, exit: (code) => { exited = { code, order: [...order] }; }, log: () => {} });
  const normal = cleanup(); // take.js's finally
  while (!order.includes("restore")) await tick(5);
  const signalled = handler("SIGTERM");
  const again = handler("SIGINT"); // a second signal waits too
  await Promise.all([normal, signalled, again]);
  assert.equal(exited.code, 130);
  assert.ok(exited.order.includes("restored") && exited.order.includes("transcode"), exited.order.join(","));
  assert.equal(row.error, "interrupted (SIGTERM)");
});

test("take cleanup: interrupted when only the transcode is left, the row is not a success", async () => {
  const { order, row, cleanup } = fakes();
  const shared = { interrupted: null };
  const handler = onInterrupt({ live: shared, row, cleanup, exit: () => {}, log: () => {} });
  const normal = cleanup();
  while (!order.includes("restored")) await tick(1);
  await handler("SIGTERM");
  await normal;
  assert.equal(row.frames, 30, "the transcode still finished");
  assert.equal(row.error, "interrupted (SIGTERM)");
});

test("take cleanup: a real SIGTERM (twice) during the restore exits 130 after it", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-take-"));
  const log = join(dir, "log");
  const script = join(dir, "take.mjs");
  writeFileSync(script, `
import { appendFileSync } from "node:fs";
import { onInterrupt, takeCleanup } from ${JSON.stringify(new URL("../bench/compare-video/lib/take-cleanup.js", import.meta.url).href)};
const note = (s) => appendFileSync(${JSON.stringify(log)}, s + "\\n");
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const row = {};
const live = { running: false, rec: { end: async () => note("end"), complete: async () => { await wait(200); note("transcode"); return {}; } }, state: {} };
const cleanup = takeCleanup({ live, row, tool: { disarm: async () => {} }, scenario: { reset: async () => {} }, unsilence: async () => {},
  restore: async () => { note("restore"); console.log("restoring"); await wait(800); note("restored"); return []; } });
const interrupted = onInterrupt({ live, row, cleanup, log: (s) => note("row " + JSON.parse(s).error) });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => interrupted(sig));
await cleanup(); // the normal end
note("normal end returned");
await new Promise(() => {});
`);
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ok) => child.stdout.on("data", (d) => { if (String(d).includes("restoring")) ok(); }));
  child.kill("SIGTERM");
  await tick(100);
  child.kill("SIGTERM");
  const code = await new Promise((ok) => child.on("exit", (c) => ok(c)));
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(code, 130);
  assert.deepEqual(lines.filter((l) => !l.startsWith("normal")), ["end", "restore", "restored", "transcode", "row interrupted (SIGTERM)"]);
});

test("recorder: end stops the capture without the transcode, complete transcodes once", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-rec-"));
  const fakeGuard = join(dir, "guard.cjs");
  writeFileSync(fakeGuard, `
process.stderr.write("capture-guard: started " + Date.now() + "\\n");
process.on("SIGINT", () => { console.log(JSON.stringify({ code: 0, signal: null, reason: "asked (SIGINT)", files: [], leaked: [] })); process.exit(0); });
setInterval(() => {}, 1000);`);
  const rec = new Recorder({ file: join(dir, "take.mov"), crop: { x: 0, y: 0, w: 10, h: 10 }, backend: "sck", guard: fakeGuard, extraArgs: [] });
  let finished = 0;
  rec.finish = async () => { finished += 1; }; // no ffmpeg in unit tests
  rec.result = async () => ({ file: rec.file });
  await rec.start();
  await rec.end();
  assert.equal(rec.guard.reason, "asked (SIGINT)");
  assert.equal(finished, 0, "end must not transcode");
  await rec.end();
  await rec.complete();
  await rec.complete();
  assert.equal(finished, 1);
});
