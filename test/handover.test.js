import { test } from "node:test";
import assert from "node:assert/strict";
import { runHandover, handoverLine } from "../src/agent/native-tools/handover.js";
import { nativeTools } from "../src/agent/native-tools/index.js";

// A run that records its status lines, and a clock the fake sleep moves forward.
function fakeRun(said = ["打开 temu 后台"]) {
  const lines = [];
  const run = { id: "r1", said, status: (state, message) => lines.push([state, message]), finish: (ok, text, state, message) => { run.ended = { ok, text, state, message }; }, stop: () => { run.stopped = true; } };
  return { run, lines };
}
const clock = () => { let t = 0; return { now: () => t, sleep: async (ms, signal) => { if (signal?.aborted) return false; t += ms; return true; } }; };

test("hand_to_user is always offered on both systems", () => {
  for (const os of ["darwin", "win32"]) assert.ok(nativeTools(os).some((t) => t.function.name === "hand_to_user"));
});

test("the run waits, says so in the user's language, and goes on once the window changed and settled", async () => {
  const { run, lines } = fakeRun();
  const c = clock();
  const screens = ["captcha", "captcha", "captcha", "seller center", "seller center", "seller center"];
  let i = 0;
  const out = await runHandover({ app: "msedge", reason: "点一下「确认是真人」" }, { agent: run, signal: new AbortController().signal }, { ...c, read: async () => screens[Math.min(i++, screens.length - 1)] });
  assert.match(out.text, /^ok: the user finished/);
  assert.deepEqual(lines[0], ["waiting", "请你完成验证，完成后自动继续"]);
  assert.equal(lines.at(-1)[0], "planning");
  assert.equal(run.ended, undefined, "never ends the run when the user finished");
});

test("the user speaking ends the wait at once", async () => {
  const { run } = fakeRun(["open the seller center"]);
  const ctl = new AbortController();
  const c = clock();
  let reads = 0;
  const out = await runHandover({ app: "Safari", reason: "tick I'm not a robot" }, { agent: run, signal: ctl.signal }, { ...c, read: async () => { if (++reads === 3) ctl.abort(new Error("steered")); return "captcha"; } });
  assert.match(out.text, /^cancelled/);
});

test("past five minutes the line says the task stays paused; at thirty the run ends paused, not failed", async () => {
  const { run, lines } = fakeRun();
  const c = clock();
  const out = await runHandover({ app: "msedge", reason: "滑块验证" }, { agent: run, signal: new AbortController().signal }, { ...c, read: async () => "captcha" });
  assert.match(out.text, /^cancelled: the run paused/);
  assert.ok(lines.some(([s, m]) => s === "waiting" && m === "仍在等你验证，任务已暂停"));
  assert.equal(run.ended.ok, false);
  assert.match(run.ended.message, /^paused: /, "a paused run asks for no refund (receipts.js)");
  assert.match(run.ended.text, /等了 30 分钟/);
  assert.ok(run.stopped);
});

test("a run asks the user at most three times", async () => {
  const { run } = fakeRun();
  run.handovers = 3;
  const out = await runHandover({ reason: "x" }, { agent: run }, { ...clock(), read: async () => "a" });
  assert.match(out.text, /^error: .*NOT DONE/);
  assert.equal(handoverLine("tick the box", "open it"), "Finish the check; I'll continue after");
});
