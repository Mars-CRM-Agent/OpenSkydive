// Native tools called by a run (loop.js -> runNativeTool) get their command runner in ctx.run and the run itself
// in ctx.agent. #165 passed the run as ctx.run, so every tool that runs a command threw "run is not a function"
// and the agent fell back to clicking. Each case here goes through AgentRun's own call path; the runner is a spy
// (agent.nativeExec), so no command runs and no app or setting changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ScriptBrain, tc } from "./fake-brain.js";
import { FakeExecutor } from "./fake-llm.js";
import { Runtime } from "../src/tools.js";
import { AgentRun } from "../src/agent/loop.js";

const mac = process.platform === "darwin";

function agentWith(call, { ax } = {}) {
  const brain = new ScriptBrain([{ calls: [call] }, { text: "Done." }]);
  const x = Object.assign(new FakeExecutor(), { async reset() {} }, ax && { ax });
  const rt = new Runtime({ pollMs: 5 }, { executor: x, vision: {}, log() {} });
  const events = [];
  const run = new AgentRun({ id: "r", instruction: "Do it.", brain, rt, emit: (e) => events.push(e), verify: false });
  return { run, brain, events };
}

// One call per tool that runs a command, with arguments that reach the runner.
const CASES = [
  ["system_appearance", { mode: "dark" }, true],
  ["files", { action: "read_pdf", path: "no-such-file-for-native-context.pdf" }, mac],
  ["reminders", { action: "list" }, mac],
  ["shortcuts", { action: "list" }, mac],
  ["numbers", { action: "read_table" }, mac],
  ["pages", { action: "write_document", text: "test" }, mac],
  ["textedit", { action: "write_document", text: "test" }, mac],
  ["quicktime", { action: "info" }, mac],
];

for (const [name, args, here] of CASES) {
  test(`${name} called by a run gets the run's command runner, not the run`, { skip: !here && "macOS tool" }, async () => {
    const { run, brain } = agentWith(tc("n", name, args));
    const cmds = [];
    run.nativeExec = async (cmd) => { cmds.push(cmd); return ""; };
    await run.start();
    assert.ok(cmds.length > 0, `${name} never reached its runner`);
    const back = JSON.stringify(brain.requests[1]?.messages ?? []);
    assert.doesNotMatch(back, /run is not a function/);
  });
}

test("without an injected runner a tool keeps its own default (ctx has no run key), and the run goes in agent", async () => {
  const { nativeContext } = await import("../src/agent/native-tools/index.js");
  const agent = { rt: { id: "rt" } }, signal = new AbortController().signal;
  const ctx = nativeContext(agent, signal);
  assert.equal("run" in ctx, false, "sh.js exec stays the default, so osascript keeps its resident worker");
  assert.equal(ctx.agent, agent);
  assert.equal(ctx.rt, agent.rt);
  assert.equal(ctx.signal, signal);
});

test("hand_to_user called by a run still pauses, and goes on once the window changed and settled", async () => {
  const screens = ["captcha", "captcha", "seller center", "seller center", "seller center", "seller center"];
  let i = 0;
  const { run, brain, events } = agentWith(tc("h", "hand_to_user", { app: "Shop", reason: "tick I'm not a robot" }), { ax: async () => screens[Math.min(i++, screens.length - 1)] });
  const r = await run.start();
  assert.ok(events.some((e) => e.type === "status" && e.state === "waiting"), "the run paused for the user");
  assert.match(JSON.stringify(brain.requests[1].messages), /ok: the user finished/);
  assert.equal(r.text, "Done.");
});
