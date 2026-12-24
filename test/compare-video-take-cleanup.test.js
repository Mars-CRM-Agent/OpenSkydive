// The end of a comparison take (bench/compare-video/lib/take-cleanup.js, recorder.js): the test machine is restored
// before the recording is transcoded, on a normal end and on a take stopped by a signal alike. Fakes stand in for
// the tool, the scenario, the recorder and the clean frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeCleanup } from "../bench/compare-video/lib/take-cleanup.js";
import { Recorder } from "../bench/compare-video/lib/recorder.js";

function fakes({ running = true, transcodeFails = false } = {}) {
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
    restore: async () => { order.push("restore"); return []; },
    done: () => order.push("done"),
  });
  return { order, row, cleanup };
}

test("take cleanup: the device and screen are restored before the transcode", async () => {
  const { order, row, cleanup } = fakes();
  await cleanup();
  assert.deepEqual(order, ["stop tool", "end capture", "reset", "disarm", "unsilence", "restore", "transcode", "done"]);
  assert.equal(row.frames, 30);
  await cleanup(); // a second signal does not run it twice
  assert.equal(order.filter((s) => s === "transcode").length, 1);
});

test("take cleanup: a failed transcode fails the take after the restore", async () => {
  const { order, row, cleanup } = fakes({ running: false, transcodeFails: true });
  await cleanup();
  assert.deepEqual(order, ["end capture", "reset", "disarm", "unsilence", "restore", "transcode", "done"]);
  assert.equal(row.error, "recorder: no video");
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
