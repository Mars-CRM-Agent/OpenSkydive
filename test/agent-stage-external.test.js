// Outside agents work in the background throughout (founder rule 2, 2026-12-24): a task an outside app starts over
// /agent/task never brings an app to the front, not even when the user speaks to it while it runs; the same step from
// a spoken command-bar instruction does (src/agent/stage.js, src/agent/steer.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLLM, text, call, FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { Engine } from "../src/engine.js";

async function service(llmUrl) {
  const provider = { name: "fake", baseUrl: llmUrl, model: "m" };
  const raised = [];
  const deps = { front: async () => ({ name: "Finder", bundle: "com.apple.finder" }), raise: async (app) => { raised.push(app); }, highRisk: async () => null, log() {} };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const runs = new RunManager(rt, { stage: () => deps });
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-openskydive-client": "Tester" }, body: JSON.stringify(body) });
  const read = async (id) => (await fetch(`${base}/agent/task?run_id=${id}`)).json();
  const until = async (id, ok) => { for (let i = 0; i < 200; i++) { const t = await read(id); if (ok(t)) return t; await new Promise((r) => setTimeout(r, 20)); } throw new Error("timed out"); };
  return { post, until, runs, raised, close: () => { srv.closeAllConnections(); srv.close(); } };
}

const typeCall = () => [call(0, { id: "t", function: { name: "type_text", arguments: JSON.stringify({ app: "Calculator", text: "42" }) } })];

test("an outside app's task never comes to the front, even when the user speaks to it mid-run", async () => {
  const llm = await fakeLLM([typeCall(), [text("Typed 42.")], [text("Done.")]]);
  const s = await service(llm.url);
  const { run_id } = await (await s.post("/agent/task", { instruction: "type 42", apps: ["Calculator"] })).json();
  const held = await s.until(run_id, (t) => t.pending.length === 1);
  s.runs.steer(run_id, "再输入一遍", { input: "voice" }); // the user talks while the outside task waits
  await s.post("/agent/task/approve", { run_id, approval_id: held.pending[0].approval_id, allow: true });
  const done = await s.until(run_id, (t) => t.state !== "running");
  const run = s.runs.runs.get(run_id);
  s.close(); llm.close();
  assert.equal(done.state, "done");
  assert.equal(run.external, true);
  assert.equal(run.stage, undefined, "no stage on an outside task");
  assert.deepEqual(s.raised, [], "nothing was raised");
});

test("the same step from a spoken command-bar instruction is shown in front", async () => {
  const llm = await fakeLLM([typeCall(), [text("Typed 42.")], [text("Done.")]]);
  const s = await service(llm.url);
  const res = await (await s.post("/agent", { instruction: "type 42", context: { input: "voice" } })).json();
  await s.runs.runs.get(res.run_id).closed;
  s.close(); llm.close();
  assert.deepEqual(s.raised, ["Calculator"]);
});
