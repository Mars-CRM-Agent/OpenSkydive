import { test } from "node:test";
import assert from "node:assert/strict";
import { quickEffort } from "../src/agent/quick-effort.js";
import { ChatBrain } from "../src/agent/chat.js";
import { Scheduler } from "../src/agent/sched.js";

const FLARE = { name: "openskydive-cloud", model: "Mars-2.0 Flare", baseUrl: "http://127.0.0.1:9/v1", reasoningStyle: "openai", reasoningDefault: "low" };

test("only the hosted default model gets the faster level", () => {
  assert.equal(quickEffort(FLARE), "minimal");
  assert.equal(quickEffort({ ...FLARE, name: "openskydive-cloud-blaze", model: "Mars-2.0 Blaze" }), undefined);
  assert.equal(quickEffort({ name: "my-relay", model: "Mars-2.0 Flare" }), undefined, "the user's own provider may refuse the value");
  assert.equal(quickEffort(undefined), undefined);
});

test("a turn's effort replaces the one sent, and is not added where none is sent", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_, init) => { sent.push(JSON.parse(init.body)); return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'); });
  const with_ = new ChatBrain({ ...FLARE, agentExtraBody: { reasoning_effort: "low" } });
  await with_.turn({ messages: [], effort: "minimal" });
  await with_.turn({ messages: [] });
  await new ChatBrain(FLARE).turn({ messages: [], effort: "minimal" });
  assert.deepEqual(sent.map((b) => b.reasoning_effort), ["minimal", "low", undefined]);
});

test("the split is asked at the faster level", async () => {
  const asked = [];
  const runs = { rt: { log() {} }, subscribe() {}, runs: new Map() };
  const s = new Scheduler(runs, { brain: () => ({ cfg: FLARE, turn: async (q) => { asked.push(q.effort); return { text: '["a","b"]' }; } }) });
  assert.deepEqual(await s.split("a，同时 b"), ["a", "b"]);
  assert.deepEqual(asked, ["minimal"]);
});
