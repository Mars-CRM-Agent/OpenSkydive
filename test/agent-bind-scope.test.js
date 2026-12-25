// Review of #243: the built-in agent shares one owner for element indices ("openskydive:agent"), so
// window bindings need their own per-run scope; otherwise a new task would keep acting in the window
// the last task bound.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, call, text, finish, FakeExecutor } from "./fake-llm.js";
import { ChatBrain } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";

test("each built-in agent run acts in its own binding scope", async () => {
  const APP = '{"app": "com.apple.calculator", ';
  const turn = (id) => [call(0, { id, function: { name: "press_key", arguments: APP + '"key": "Escape"}' } }), finish("tool_calls")];
  const scopes = [];
  const x = new FakeExecutor();
  const rt = { run: (fn, opts) => { scopes.push(opts?.scope); return fn(); }, engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  for (const id of ["r1", "r2"]) {
    const llm = await fakeLLM([turn(id), [text("Done.")]]);
    try {
      const run = new AgentRun({ id, instruction: "press escape", brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit: () => {} });
      assert.equal((await run.start()).ok, true);
    } finally { llm.close(); }
  }
  assert.deepEqual([...new Set(scopes.filter(Boolean))], ["agent:r1", "agent:r2"]);
});
