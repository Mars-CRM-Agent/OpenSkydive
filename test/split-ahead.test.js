// The first turn is planned while a sentence is split into tasks (src/agent/split-ahead.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc, gate } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { Engine } from "../src/engine.js";
import { Scheduler, startScheduled, steerScheduled } from "../src/agent/sched.js";
import { canPlanAhead } from "../src/agent/split-ahead.js";

const CALC = "com.apple.calculator", NOTES = "com.apple.TextEdit";
const SAID = "在计算器里输入 42，同时在文本编辑里写一行字";
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

function setup(replies) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m", contextTokens: 32768 };
  const ran = [], events = [], split = gate();
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) },
    run: (fn, o) => { ran.push(o?.label ?? ""); return fn(); }, engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const brains = [];
  const runs = new RunManager(rt, { planner: () => { const b = new ScriptBrain(replies[brains.length]); brains.push(b); return b; } });
  runs.sched = new Scheduler(runs, { brain: () => ({ turn: async () => ({ text: await split.p }) }) });
  runs.subscribe((e) => events.push(e));
  return { runs, ran, events, split, brains, acts: () => ran.filter((l) => /OpenSkydive/.test(l)) };
}
const look = (app) => ({ text: "looking", calls: [tc("c1", "observe", { app })] });

test("the planner is asked at once, and nothing runs or shows before the split answers", async () => {
  const s = setup([[look(CALC), { text: "42" }]]);
  const run = await startScheduled(s.runs, SAID);
  await tick();
  assert.equal(s.brains[0].requests.length, 1, "asked while the split is open");
  assert.equal(s.acts().length, 0);
  assert.ok(!s.events.some((e) => e.type === "tool" || e.type === "text"));
  s.split.open(JSON.stringify([SAID]));
  await run.closed;
  assert.equal(run.result.text, "42");
  assert.equal(run.instruction, SAID);
  const asks = s.brains[0].requests.map((q) => JSON.stringify(q.messages));
  assert.equal(new Set(asks).size, asks.length, "no turn was asked twice");
  assert.match(asks[1], /state of com\.apple\.calculator/, "the held turn's own call ran and was answered");
});

test("several tasks: the turn is dropped unseen, each task plans with its own words only", async () => {
  const s = setup([[look(NOTES), look(CALC), { text: "42" }], [look(NOTES), { text: "写好了" }]]);
  const a = await startScheduled(s.runs, SAID);
  await tick();
  s.split.open(JSON.stringify(["在计算器里输入 42", "在文本编辑里写一行字"]));
  await tick();
  const [, b] = [...s.runs.runs.values()];
  await Promise.all([a.closed, b.closed]);
  const words = (q) => JSON.stringify(q.messages.filter((m) => m.role === "user"));
  assert.match(words(s.brains[0].requests[1]), /输入 42/);
  assert.doesNotMatch(words(s.brains[0].requests[1]), /写一行字/);
  assert.deepEqual([a.instruction, a.said, b.instruction], ["在计算器里输入 42", ["在计算器里输入 42"], "在文本编辑里写一行字"]);
  assert.deepEqual([a.result.text, b.result.text], ["42", "写好了"]);
  const tools = s.events.filter((e) => e.type === "tool" && e.state === "started" && e.run_id === a.id).map((e) => e.args.app);
  assert.deepEqual(tools, [CALC], "the dropped turn's call on the other app never ran");
});

test("stopped while the split is open: nothing runs and no task is started beside it", async () => {
  const s = setup([[look(CALC), { text: "42" }]]);
  const run = await startScheduled(s.runs, SAID);
  await tick();
  s.runs.stop(run.id);
  await run.closed;
  s.split.open(JSON.stringify(["在计算器里输入 42", "在文本编辑里写一行字"]));
  await tick();
  assert.equal(run.result.state, "stopped");
  assert.equal(s.runs.runs.size, 1);
  assert.equal(s.acts().length, 0);
});

test("words added while the split is open are kept by the first task", async () => {
  const s = setup([[look(NOTES), look(CALC), { text: "43" }], [{ text: "写好了" }]]);
  const a = await startScheduled(s.runs, SAID);
  await tick();
  await steerScheduled(s.runs, a.id, "不对，改成 43");
  await tick();
  s.split.open(JSON.stringify(["在计算器里输入 42", "在文本编辑里写一行字"]));
  await a.closed;
  const last = JSON.stringify(s.brains[0].requests.at(-1).messages);
  assert.match(last, /改成 43/);
  assert.doesNotMatch(last, /写一行字/);
  assert.deepEqual(a.said, ["在计算器里输入 42", "不对，改成 43"]);
});

test("a correction, a drawing or a point shot is split first, as before", () => {
  assert.equal(canPlanAhead(SAID), true);
  assert.equal(canPlanAhead("不对，打开记事本，写一句话"), false);
  assert.equal(canPlanAhead("打开画图，画一只猫"), false);
  assert.equal(canPlanAhead(SAID, { point: { batch: "b" } }), false);
});
