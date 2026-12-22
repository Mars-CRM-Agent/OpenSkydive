// #135: an answer the output limit cut off is continued and joined, not shown as complete.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, text, finish, FakeExecutor } from "./fake-llm.js";
import { ChatBrain } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { CONTINUE, MAX_CONTINUES } from "../src/agent/cutoff.js";

const rtFor = (x) => ({ run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} });

function runWith(url, instruction = "write a short guide") {
  const brain = new ChatBrain({ name: "fake", baseUrl: url, model: "m" });
  return new AgentRun({ id: "r1", instruction, brain, rt: rtFor(new FakeExecutor()), emit: () => {}, verify: false });
}

test("an answer cut off by the output limit is continued and the parts are joined", async () => {
  const llm = await fakeLLM([
    [text("Step 1: load the data. "), finish("length")],
    [text("Step 2: fit the model."), finish("stop")],
  ]);
  const run = runWith(llm.url);
  const res = await run.start();
  llm.close();
  assert.equal(res.ok, true);
  assert.equal(res.text, "Step 1: load the data. Step 2: fit the model.");
  const second = llm.requests[1].messages;
  assert.equal(second.at(-2).role, "assistant");
  assert.equal(second.at(-2).content, "Step 1: load the data.");
  assert.equal(second.at(-1).content, CONTINUE);
  const answers = run.thread.log.filter((m) => m.role === "assistant").map((m) => m.content);
  assert.deepEqual(answers, ["Step 1: load the data.", "Step 2: fit the model."], "each part is logged once");
});

test("continuing stops after MAX_CONTINUES and returns what was written", async () => {
  const parts = Array.from({ length: MAX_CONTINUES + 1 }, (_, i) => `p${i} `);
  const llm = await fakeLLM(parts.map((p) => [text(p), finish("length")]));
  const res = await runWith(llm.url).start();
  llm.close();
  assert.equal(llm.requests.length, MAX_CONTINUES + 1);
  assert.equal(res.text, parts.join("").trim());
});

test("an answer that ends normally is not continued", async () => {
  const llm = await fakeLLM([[text("Done."), finish("stop")]]);
  const res = await runWith(llm.url).start();
  llm.close();
  assert.equal(llm.requests.length, 1);
  assert.equal(res.text, "Done.");
});
