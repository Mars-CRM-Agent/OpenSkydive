// Spoken follow-ups during a run (src/agent/steer.js): an addition waits for the next turn without aborting the step
// under way; a correction aborts and replans; the same sentence sent twice counts once; typed steers abort as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { steerKind, steerRun } from "../src/agent/steer.js";

test("additions, corrections and repeats are told apart", () => {
  assert.deepEqual(steerKind(["打开计算器"], "算一下二十五乘以四"), { kind: "add", text: "算一下二十五乘以四" });
  assert.equal(steerKind(["打开计算器"], "不对，打开备忘录").kind, "change");
  assert.equal(steerKind(["open Calculator"], "no, open Notes instead").kind, "change");
  assert.equal(steerKind(["打开计算器"], "打开计算器。").kind, "repeat");
  assert.deepEqual(steerKind(["打开计算器"], "打开计算器，算一下三乘七"), { kind: "add", text: "算一下三乘七" }, "a take sent early, then whole");
  assert.equal(steerKind(["打开计算器"], "打开计算器，不对，打开备忘录").kind, "change");
  assert.equal(steerKind(["open Notes"], "and note down milk").kind, "add");
});

function fakeRun() {
  const r = { said: ["打开计算器"], calls: [], gate: null, rt: { log() {} } };
  r.steer = (text, context, queue = false) => { r.said.push(text); r.calls.push({ text, queue }); };
  return r;
}
const deps = { front: async () => null, raise: async () => {}, highRisk: async () => null, log() {} };

test("a spoken addition is queued, a spoken correction aborts, a typed steer always aborts", () => {
  const r = fakeRun();
  steerRun(r, "算一下二十五乘以四", { input: "voice" }, deps);
  steerRun(r, "算一下二十五乘以四", { input: "voice" }, deps);
  steerRun(r, "不对，换成三十", { input: "voice" }, deps);
  steerRun(r, "then divide by two", undefined, deps);
  assert.deepEqual(r.calls, [
    { text: "算一下二十五乘以四", queue: true }, { text: "不对，换成三十", queue: false }, { text: "then divide by two", queue: false },
  ]);
  assert.ok(r.stage, "the spoken steer put the run in front");
});

test("a live (realtime) run keeps steering as before", () => {
  const r = { ...fakeRun(), live: true };
  r.steer = (text, context, queue = false) => r.calls.push({ text, queue });
  steerRun(r, "再加上一百", { input: "voice" }, deps);
  assert.deepEqual(r.calls, [{ text: "再加上一百", queue: false }]);
});

// End to end through RunManager: the model turn under way finishes and the addition shows up in the next request.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc, gate } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { Engine } from "../src/engine.js";

const CALC = "com.apple.calculator";
function manager(planner) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m", contextTokens: 32768 };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  return new RunManager(rt, { planner: () => planner, stage: () => deps });
}

for (const [how, context, interrupted] of [["spoken", { input: "voice" }, false], ["typed", undefined, true]]) {
  test(`a ${how} addition mid-turn ${interrupted ? "interrupts the turn" : "lets the turn finish"} and reaches the next request`, async () => {
    const hold = gate(), asked = gate();
    const planner = new ScriptBrain([
      async () => { asked.open(); await hold.p; return { calls: [tc("a", "type_text", { app: CALC, text: "25*4" })] }; },
      { calls: [tc("v", "observe", { app: CALC, screenshot: true })] },
      { text: "100." },
    ]);
    const runs = manager(planner);
    const run = runs.start("打开计算器", { context: { input: "voice" } });
    await asked.p;
    runs.steer(run.id, "算一下二十五乘以四", context);
    hold.open();
    await run.closed;
    const users = planner.requests.at(-1).messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
    assert.ok(users.some((u) => u.endsWith("算一下二十五乘以四")), "the addition is in the conversation");
    const typed = planner.requests.flatMap((q) => q.messages).filter((m) => m.role === "assistant" && m.tool_calls?.some((c) => c.function.name === "type_text"));
    assert.equal(typed.length > 0, !interrupted, interrupted ? "the typed steer aborted the turn" : "the turn under way was kept");
  });
}

// MBP voice chain 2026-12-25: "再加上一百" came while the answer "100" was being checked; the run ended without it.
test("a spoken addition queued while the answer is checked is taken up, not dropped", async () => {
  const planner = new ScriptBrain([{ text: "100." }, { text: "200." }]);
  const runs = manager(planner);
  const run = runs.start("算一下二十五乘以四", { context: { input: "voice" } });
  let once = false; // the check (a judge's model call in the real run) lets the answer stand; the steer lands during it
  run.verifier.review = async () => { if (!once) { once = true; runs.steer(run.id, "再加上一百", { input: "voice" }); } return null; };
  await run.closed;
  assert.equal(run.result.text, "200.");
  const users = planner.requests.at(-1).messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
  assert.ok(users.some((u) => u.endsWith("再加上一百")), "the addition reached the model");
});
