// The planner's own "not done" over a state the verdict judged done goes back once to look again (src/agent/doubt.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";

const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const runOf = (brain) => new AgentRun({ id: "r", instruction: "在计算器里输入 12", brain, rt: rt(), emit() {}, judge: true });
const isVerdict = (req) => req.messages[0].role === "system" && req.messages[0].content.startsWith("You check whether");
const isDoubt = (req) => JSON.stringify(req.messages).includes("You answered that the task is not done");

test("a planner's not done over a DONE verdict looks again once; done then, the run ends done", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("t", "type_text", { app: "Calculator", text: "12" })] },
    { calls: [tc("o", "observe", { app: "Calculator" })] },
    { text: "NOT DONE: I am not sure the 12 went in." },
    { text: "1. 12: shown in the display\nDONE" },
    { calls: [tc("o2", "observe", { app: "Calculator", screenshot: true })] },
    { text: "12 is in the display." },
  ]);
  const res = await runOf(brain).start();
  assert.equal(res.ok, true);
  assert.equal(brain.requests.filter(isVerdict).length, 1, "the look changed nothing: the DONE verdict stands");
  assert.equal(brain.requests.filter(isDoubt).length >= 1, true, "the planner was told what the check saw");
});

test("asked once: a second not done ends the run not done, in the planner's words", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("t", "type_text", { app: "Calculator", text: "12" })] },
    { calls: [tc("o", "observe", { app: "Calculator" })] },
    { text: "NOT DONE: I am not sure the 12 went in." },
    { text: "DONE" },
    { calls: [tc("o2", "observe", { app: "Calculator", screenshot: true })] },
    { text: "NOT DONE: the display shows 1 only." },
    { text: "DONE" },
  ]);
  const res = await runOf(brain).start();
  assert.equal(res.ok, false);
  assert.match(res.text, /the display shows 1 only/);
});

test("a not done the verdict agrees with ends the run at once", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("t", "type_text", { app: "Calculator", text: "1" })] },
    { calls: [tc("o", "observe", { app: "Calculator" })] },
    { text: "NOT DONE: only 1 went in." },
    { text: "1. 12: missing, the display shows 1\nNOT DONE: the display shows 1" },
  ]);
  const res = await runOf(brain).start();
  assert.equal(res.ok, false);
  assert.equal(brain.requests.filter(isDoubt).length, 0);
});
