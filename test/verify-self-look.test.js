// With a judge, an answer given before the planner looked again is checked by the run's own look
// (src/agent/look.js via verify.js lookNow): no "Before you answer" turn, the verdict sees a fresh state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";

const SET = "System Settings";
const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const runOf = (brain, events, extra = {}) => new AgentRun({ id: "r", instruction: "Turn on Dark Mode.", brain, rt: rt(), emit: (e) => events.push(e), judge: true, ...extra });

test("judge: an answer right after an action is checked by the run's own look, without a model turn", async () => {
  const events = [];
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, element: 7 })] },
    { text: "Dark Mode has been turned on." }, // claimed without looking
    { text: "DONE" }, // verdict on the run's own look
  ]);
  const res = await runOf(brain, events).start();
  assert.equal(brain.requests.length, 3, "click turn, answer turn, verdict: no observe turn");
  assert.match(brain.requests[2].messages[0].content, /^You check whether a computer task was done/);
  assert.equal(res.ok, true);
  assert.equal(res.text, "Dark Mode has been turned on.");
  const looks = events.filter((e) => e.type === "tool" && e.name === "observe");
  assert.deepEqual(looks.map((e) => e.state), ["started", "done"]);
  assert.equal(looks[0].args.check, true);
});

test("judge: NOT DONE after the run's own look sends the planner back to work", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, element: 7 })] },
    { text: "Dark Mode has been turned on." },
    { text: "NOT DONE: the Light appearance is still selected" },
    { calls: [tc("c2", "click", { app: SET, element: 9 })] },
    { text: "Dark Mode is on now." },
    { text: "DONE" },
  ]);
  const res = await runOf(brain, []).start();
  assert.match(brain.requests[3].messages.at(-1).content, /says the task is not done: the Light appearance is still selected/);
  assert.equal(brain.requests.length, 6);
  assert.equal(res.text, "Dark Mode is on now.");
});

test("without a judge the planner is still asked to observe", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, element: 7 })] },
    { text: "Dark Mode has been turned on." },
    { calls: [tc("o", "observe", { app: SET, screenshot: true })] },
    { text: "Dark Mode is on." },
  ]);
  await runOf(brain, [], { judge: false }).start();
  assert.ok(brain.requests[2].messages.some((m) => typeof m.content === "string" && m.content.startsWith("Before you answer")));
});

test("judge: a steer during the verdict goes on with the steer instead of ending the run with Error: steered", async () => {
  let run;
  const brain = new ScriptBrain([
    { calls: [tc("c", "click", { app: SET, element: 7 })] },
    { text: "Dark Mode has been turned on." },
    (req, signal) => { run.steer("Also turn the volume down."); return signal.aborted ? { text: "" } : { text: "DONE" }; }, // verdict, steered mid-call
    { text: "Dark Mode is on and the volume is down." },
    { text: "DONE" },
  ]);
  run = runOf(brain, []);
  const res = await run.start();
  assert.equal(res.ok, true);
  assert.equal(res.text, "Dark Mode is on and the volume is down.");
  assert.ok(brain.requests[3].messages.some((m) => String(m.content).includes("Also turn the volume down.")), "the steer reaches the planner");
});
