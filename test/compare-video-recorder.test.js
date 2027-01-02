// The comparison video's recorder ending (bench/compare-video/lib/capture-guard.js, replayd.js, recorder.js):
// the guard stops the recorder when asked, when the take dies, or at the time limit, escalates a recorder that
// ignores SIGINT, and reports a recording replayd still writes. Fakes stand in for screencapture and replayd.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guard } from "../bench/compare-video/lib/capture-guard.js";
import { parseOpenRecordings, added } from "../bench/compare-video/lib/replayd.js";
import { Recorder } from "../bench/compare-video/lib/recorder.js";

const posix = process.platform !== "win32";
const REC = "/Users/x/Library/Group Containers/group.com.apple.screencapture/ScreenRecordings/AB-12.mov";

// A fake screencapture: "opens" a replayd recording (a line in <dir>/open) while it runs. mode ok: SIGINT ends it
// and closes the recording; leak: SIGINT ends it but the recording stays open; stubborn: ignores SIGINT,
// SIGTERM ends it.
function fake(mode) {
  const dir = mkdtempSync(join(tmpdir(), "osd-rec-"));
  const script = join(dir, "fake.cjs");
  writeFileSync(script, `
const fs = require("fs"); const open = ${JSON.stringify(join(dir, "open"))};
const end = (code) => { if (${JSON.stringify(mode)} !== "leak") fs.writeFileSync(open, ""); process.exit(code); };
process.on("SIGINT", () => { if (${JSON.stringify(mode)} !== "stubborn") end(0); });
process.on("SIGTERM", () => end(143));
fs.writeFileSync(open, ${JSON.stringify(REC)});
setInterval(() => {}, 1000);`);
  const openRecordings = async () => new Set(existsSync(join(dir, "open")) ? readFileSync(join(dir, "open"), "utf8").split("\n").filter(Boolean) : []);
  return { dir, script, openRecordings };
}
const quick = { steps: [[300, "SIGINT"], [300, "SIGTERM"], [300, "SIGKILL"]], settleMs: 300, pollMs: 100, log: () => {} };

test("replayd: lsof -Fn output yields only ScreenRecordings movies", () => {
  const out = ["p36781", "f10", `n${REC}`, "f11", "n/Users/x/Movies/other.mov", "n/usr/lib/dyld", ""].join("\n");
  assert.deepEqual([...parseOpenRecordings(out)], [REC]);
  assert.deepEqual(added(new Set(["a"]), new Set(["a", "b"])), ["b"]);
});

test("guard: an asked stop ends the recorder with SIGINT and finds nothing left open", { skip: !posix }, async () => {
  const f = fake("ok");
  const control = {};
  const run = guard({ parent: process.pid, maxS: 60, cmd: process.execPath, args: [f.script], openRecordings: f.openRecordings, ...quick, control });
  while (!(await f.openRecordings()).size) await new Promise((ok) => setTimeout(ok, 20)); // ready for SIGINT, as in the next test
  control.stop("asked (SIGINT)");
  const r = await run;
  assert.equal(r.code, 0);
  assert.match(r.reason, /asked \(SIGINT\)/);
  assert.deepEqual(r.files, [REC]);
  assert.deepEqual(r.leaked, []);
});

test("guard: a take that dies without stopping still ends the recording", { skip: !posix }, async () => {
  const f = fake("ok");
  // The take dies only once the recorder is ready (its handlers are in place when it opens the recording), so a
  // loaded host cannot deliver the guard's SIGINT before the fake recorder handles it.
  const take = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const run = guard({ parent: take.pid, maxS: 60, cmd: process.execPath, args: [f.script], openRecordings: f.openRecordings, ...quick, control: {} });
  while (!(await f.openRecordings()).size) await new Promise((ok) => setTimeout(ok, 20));
  take.kill("SIGKILL");
  const r = await run;
  assert.equal(r.code, 0);
  assert.match(r.reason, /exited without stopping/);
  assert.deepEqual(r.leaked, []);
});

test("guard: the time limit ends the recording", { skip: !posix }, async () => {
  const f = fake("ok");
  const at = Date.now();
  const r = await guard({ parent: process.pid, maxS: 1, cmd: process.execPath, args: [f.script], openRecordings: f.openRecordings, ...quick, control: {} });
  assert.match(r.reason, /time limit 1 s/);
  assert.ok(Date.now() - at < 5000);
});

test("guard: a recorder that ignores SIGINT is asked again, then terminated", { skip: !posix }, async () => {
  const f = fake("stubborn");
  const r = await guard({ parent: process.pid, maxS: 1, cmd: process.execPath, args: [f.script], openRecordings: f.openRecordings, ...quick, control: {} });
  assert.equal(r.code, 143);
  assert.deepEqual(r.leaked, []);
});

test("guard: a recording replayd still writes is reported with its path", { skip: !posix }, async () => {
  const f = fake("leak");
  const r = await guard({ parent: process.pid, maxS: 1, cmd: process.execPath, args: [f.script], openRecordings: f.openRecordings, ...quick, control: {} });
  assert.equal(r.code, 0);
  assert.deepEqual(r.leaked, [REC]);
});

test("recorder: a leaked recording fails stop() with the file's path, before any encode", { skip: !posix }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-rec-"));
  const fakeGuard = join(dir, "guard.cjs");
  writeFileSync(fakeGuard, `
process.stderr.write("capture-guard: started " + Date.now() + "\\n");
process.on("SIGINT", () => { console.log(JSON.stringify({ code: 0, signal: null, reason: "asked (SIGINT)", files: [${JSON.stringify(REC)}], leaked: [${JSON.stringify(REC)}] })); process.exit(1); });
setInterval(() => {}, 1000);`);
  const rec = new Recorder({ file: join(dir, "take.mov"), crop: { x: 0, y: 0, w: 100, h: 100 }, backend: "sck", guard: fakeGuard });
  await rec.start();
  assert.ok(Number.isFinite(rec.startWall));
  await assert.rejects(rec.stop(), (e) => e.message.includes("replayd is still writing") && e.message.includes(REC));
});

test("recorder: the guard is started detached with the take's pid and the time limit", { skip: !posix }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-rec-"));
  const fakeGuard = join(dir, "guard.cjs");
  writeFileSync(fakeGuard, `
require("fs").writeFileSync(${JSON.stringify(join(dir, "argv"))}, JSON.stringify(process.argv.slice(2)));
process.stderr.write("capture-guard: started " + Date.now() + "\\n");
process.on("SIGINT", () => { console.log(JSON.stringify({ code: 0, signal: null, reason: "asked (SIGINT)", files: [], leaked: [] })); process.exit(0); });
setInterval(() => {}, 1000);`);
  const rec = new Recorder({ file: join(dir, "take.mov"), crop: { x: 1, y: 2, w: 3, h: 4 }, backend: "sck", guard: fakeGuard, maxSeconds: 300, extraArgs: [] });
  rec.finish = async () => {}; // no ffmpeg in unit tests
  await rec.start();
  const argv = JSON.parse(readFileSync(join(dir, "argv"), "utf8"));
  assert.deepEqual(argv.slice(0, 4), [String(process.pid), "300", "--", "screencapture"]);
  assert.ok(argv.includes("-R1,2,3,4") && !argv.includes("-V"));
  await rec.stop();
  assert.equal(rec.guard.reason, "asked (SIGINT)");
});

// The guard's command line: usage errors exit 2.
test("guard CLI: a missing -- is a usage error", { skip: !posix }, () => {
  const r = spawnSync(process.execPath, [new URL("../bench/compare-video/lib/capture-guard.js", import.meta.url).pathname, "1", "2", "x"]);
  assert.equal(r.status, 2);
});
