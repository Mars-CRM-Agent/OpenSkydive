// A payment inside whole tasks (src/consent/): the built-in planner, an MCP client, a delegated agent, realtime audio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PAGES, fakeApp } from "./consent-fakes.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { Runtime } from "../src/tools.js";
import { RunManager } from "../src/agent/runs.js";
import { DelegateRun } from "../src/agent/delegate.js";
import { AudioSession } from "../src/agent/audio.js";

function world(page = PAGES.zhPay) {
  const f = fakeApp(page), dir = mkdtempSync(join(tmpdir(), "osd-pay-"));
  const cfg = { logDir: dir, pollMs: 1, executor: {}, provider: { name: "fake", model: "m" }, providers: [{ name: "fake", model: "m", baseUrl: "http://127.0.0.1:1" }], agent: {} };
  const rt = new Runtime(cfg, { executor: f.x, vision: {}, consent: f.gate, log: () => {} });
  return { ...f, rt };
}
const pay = (x) => tc("p", "click", { app: "Shop", element: x.at("立即支付") });
const start = (rt, replies, words) => { const runs = new RunManager(rt, { planner: () => new ScriptBrain(replies), memory: () => null }); return { runs, run: runs.start(words) }; };

test("the built-in planner: Decline ends the task with an explanation, and the model gets no second try", async () => {
  const { x, rt, sent, asked } = world();
  x.reply = () => false;
  const { run } = start(rt, [{ calls: [tc("o", "observe", { app: "Shop" })] }, { calls: [pay(x)] }, { calls: [pay(x)] }, { text: "paid" }], "帮我买一杯咖啡");
  await run.closed;
  assert.equal(run.result.ok, false); assert.equal(run.result.text, "没有付款：你拒绝了这次付款，任务已停下。");
  assert.equal(asked.length, 1); assert.equal(asked[0].run_id, run.id);
  assert.deepEqual(sent.filter(([m]) => m === "click"), []);
});

test("the built-in planner: Agree pays once and the task goes on", async () => {
  const { x, rt, sent } = world();
  const { run } = start(rt, [{ calls: [tc("o", "observe", { app: "Shop" })] }, { calls: [pay(x)] }, { text: "已下单。" }], "帮我买一杯咖啡");
  await run.closed;
  assert.equal(run.result.text, "已下单。");
  assert.equal(sent.filter(([m]) => m === "click").length, 1);
});

test("Stop during the question pays nothing", async () => {
  const { x, rt, sent } = world();
  const { runs, run } = start(rt, [{ calls: [tc("o", "observe", { app: "Shop" })] }, { calls: [pay(x)] }, { text: "x" }], "buy a coffee");
  x.reply = () => { runs.stop(run.id); return null; };
  await run.closed;
  assert.equal(run.result.state, "stopped"); assert.deepEqual(sent.filter(([m]) => m === "click"), []);
});

test("an MCP client is told not to retry, and its retry is not asked about", async () => {
  const { x, rt, asked, sent } = world();
  x.reply = () => false;
  await rt.call("observe", { app: "Shop" }, "claude-code");
  const act = () => rt.call("act", { app: "Shop", steps: [{ click: x.at("立即支付") }] }, "claude-code");
  const r = await act();
  assert.equal(r.isError, true); assert.match(JSON.stringify(r), /payment not approved \(declined\).*Do not repeat it/);
  assert.equal(asked[0].run_id, null); assert.ok(asked[0].client);
  assert.equal((await act()).isError, true);
  assert.equal(asked.length, 1); assert.deepEqual(sent.filter(([m]) => m === "click"), []);
});

test("a delegated agent's run ends at the refusal", async () => {
  const { x, rt } = world();
  x.reply = () => false;
  const finals = [], run = new DelegateRun({ id: "d1", instruction: "帮我买一杯咖啡", hub: { label: () => "Claude Code" }, rt, emit: (e) => { if (e.type === "final") finals.push(e); } });
  await run.call("observe", { app: "Shop" });
  await run.call("act", { app: "Shop", steps: [{ click: x.at("立即支付") }] });
  clearTimeout(run.idle);
  assert.equal(finals.length, 1); assert.equal(finals[0].text, "没有付款：你拒绝了这次付款，任务已停下。");
});

test("realtime audio: speech answers the question and never steers or stops the task", async () => {
  const { x, rt, gate } = world();
  await x.ax("Shop");
  x.reply = () => null;
  const steered = [], sentToApp = [];
  const runs = { rt, active: { id: "r1", instruction: "x", said: ["x"] }, runs: new Map(), subscribe: () => () => {}, steer: (...a) => steered.push(a), stop: (...a) => steered.push(a), provider() { throw new Error("none"); } };
  const s = new AudioSession({ runs, ws: { send: (m) => sentToApp.push(JSON.parse(m)), close() {} }, open: async () => ({ audio() {}, audioEnd() {}, note() {}, toolResponse() {}, close() {} }) });
  const paid = x.click("Shop", x.at("立即支付"));
  while (!gate.current) await new Promise((r) => setTimeout(r, 1));
  const word = Buffer.alloc(12800); for (let i = 4800; i < 6400; i++) word.writeInt16LE(Math.round(6000 * Math.sin(i / 4)), i * 2); // 300 ms of quiet, then 100 ms of sound
  const say = (text, at) => { s.audio(word); s.onset = at; s.live({ serverContent: { inputTranscription: { text } } }); s.live({ serverContent: { turnComplete: true } }); };
  assert.match(await s.listener.dispatch("steer_task", { text: "同意" }), /answering a payment question/);
  assert.match(await s.listener.dispatch("stop_task", {}), /answering a payment question/);
  say("同意", Date.now()); // before the question has been played
  gate.asked(gate.current.id);
  say("同意", Date.now() - 50); // began while it was played
  await new Promise((r) => setTimeout(r, 330));
  say("我想想", Date.now());
  assert.equal(gate.pending, true);
  say("同意", Date.now());
  assert.equal(gate.pending, true, "other words were said right before it");
  gate.speech.stretches.length = 0; // 3 s of quiet
  await new Promise((r) => setTimeout(r, 5)); // and the other words were judged no change before it
  say("同意", Date.now());
  assert.equal(gate.current?.step != null, true, "a yes opens the amount step");
  await new Promise((r) => setTimeout(r, 330));
  gate.speech.stretches.length = 0;
  say("九十九", Date.now());
  assert.equal(await paid, "ok");
  assert.deepEqual(steered, []);
  s.close();
});

test("words typed while the payment is asked change the order: nothing is paid, the task goes on and asks again (item 1152)", async () => {
  const { x, rt, sent, asked } = world();
  let n = 0, runs, run;
  x.reply = () => (n++ === 0 ? (runs.steer(run.id, "改成两杯", {}), null) : true);
  ({ runs, run } = start(rt, [{ calls: [tc("o", "observe", { app: "Shop" })] }, { calls: [pay(x)] }, { calls: [pay(x)] }, { text: "已改成两杯并下单。" }], "帮我买一杯咖啡"));
  await run.closed;
  assert.equal(asked.length, 2, "asked again after the change");
  assert.equal(sent.filter(([m]) => m === "click").length, 1, "paid once, after the second question");
  assert.equal(run.result.text, "已改成两杯并下单。");
});
