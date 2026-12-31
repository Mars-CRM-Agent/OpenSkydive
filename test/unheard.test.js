// A run does not end on an answer that was already being given when the user spoke again (loop.js, voice-direct.js unheard).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";

const run = (replies, unheard) => {
  const brain = new ScriptBrain(replies);
  const r = new AgentRun({ id: "u", instruction: "在计算器里输入42", brain, rt: { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} }, emit() {}, verify: false });
  if (unheard) r.unheard = unheard;
  return { r, brain };
};
const typed = (id, text) => ({ calls: [tc(id, "type_text", { app: "Calculator", text })] });

test("words that came during the answer are done before the run ends", async () => {
  let left = 1;
  const { r, brain } = run([typed("a", "42"), { text: "已输入 42。" }, typed("b", "43"), { text: "已改成 43。" }], async () => left-- > 0);
  const res = await r.start();
  assert.equal(res.text, "已改成 43。");
  assert.equal(brain.requests.length, 4);
});

test("without such words the first answer ends the run", async () => {
  for (const f of [null, async () => false]) { const { r } = run([typed("a", "42"), { text: "已输入 42。" }, { text: "多余" }], f); assert.equal((await r.start()).text, "已输入 42。"); }
});
