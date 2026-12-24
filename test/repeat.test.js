// The same request sent again in one conversation (src/agent/repeat.js). On v0.1.53 a second
// "打开备忘录，画一个鹈鹕骑自行车" within 15 minutes often observed once, or called no tool, and answered
// "已画好" over the earlier drawing; the run counted as done and kept its credits (2026-12-24, runs
// 219597b7, c9a21903, 08b41799, c4eee96d).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Thread } from "../src/agent/thread.js";
import { Engine } from "../src/engine.js";
import { REPEAT_NOTE, REPEAT_PUSH, sameRequest } from "../src/agent/repeat.js";

const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const userTexts = (req) => req.messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
const lastUser = (req) => userTexts(req).at(-1);
const DRAW = "在计算器里输入42";

// One run on `thread`; returns {res, brain}.
async function runOn(thread, instruction, replies, extra = {}) {
  const brain = new ScriptBrain(replies);
  const res = await new AgentRun({ id: `r${thread.log.length}`, instruction, brain, rt: rt(), emit() {}, thread, ...extra }).start();
  return { res, brain };
}

// A first run that did the task (an action in the app, then the answer).
const doneOnce = (thread, instruction = DRAW) => runOn(thread, instruction, [
  { calls: [tc("t", "type_text", { app: "Calculator", text: "42" })] },
  { text: "已输入 42。" },
]);

test("the same words count as the same request; punctuation, case and spaces do not matter", () => {
  assert.equal(sameRequest("打开备忘录，画一个鹈鹕骑自行车", "打开备忘录 画一个鹈鹕骑自行车。"), true);
  assert.equal(sameRequest("Draw a pelican.", "draw a pelican"), true);
  assert.equal(sameRequest("打开备忘录，画一个鹈鹕骑自行车", "再大一点"), false);
});

test("a repeated request that an earlier run did is marked as asked again", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { brain } = await runOn(thread, DRAW, [{ calls: [tc("t2", "type_text", { app: "Calculator", text: "42" })] }, { text: "又输入了 42。" }]);
  assert.ok(lastUser(brain.requests[0]).includes(REPEAT_NOTE));
  assert.ok(lastUser(brain.requests[0]).endsWith(DRAW));
});

test("a follow-up in other words is not marked", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { brain, res } = await runOn(thread, "再大一点", [{ calls: [tc("t2", "type_text", { app: "Calculator", text: "4" })] }, { text: "好了。" }]);
  assert.ok(!userTexts(brain.requests[0]).some((t) => t.includes(REPEAT_NOTE)));
  assert.equal(res.ok, true);
});

test("a repeat answered without any action is sent back once, and a second such answer ends not done", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { brain, res } = await runOn(thread, DRAW, [
    { calls: [tc("o", "observe", { app: "Calculator" })] },
    { text: "计算器里已经输入好了 42。" },
    { text: "已经输入好了。" },
  ]);
  assert.ok(userTexts(brain.requests[2]).includes(REPEAT_PUSH));
  assert.equal(brain.requests.length, 3);
  assert.equal(res.ok, false);
  assert.match(res.text, /^未完成：/);
});

test("a repeat that only clicks, where the earlier run typed, is sent back too", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { brain, res } = await runOn(thread, DRAW, [
    { calls: [tc("c", "click", { app: "Calculator", element: 1 })] },
    { text: "已输入好了 42。" },
    { text: "已输入好了 42。" },
  ]);
  assert.ok(brain.requests.some((req) => userTexts(req).includes(REPEAT_PUSH)));
  assert.equal(res.ok, false);
});

test("a repeat with no tool call at all is caught too", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { res } = await runOn(thread, DRAW, [{ text: "已输入好了 42。" }]);
  assert.equal(res.ok, false);
});

test("a repeat that does the work again ends done, with no request more than a first run", async () => {
  const again = [{ calls: [tc("t2", "type_text", { app: "Calculator", text: "42" })] }, { text: "又输入了 42。" }];
  const first = await runOn(new Thread(), DRAW, again);
  const thread = new Thread();
  await doneOnce(thread);
  const { brain, res } = await runOn(thread, DRAW, again);
  assert.equal(res.ok, true);
  assert.equal(res.text, "又输入了 42。");
  assert.equal(brain.requests.length, first.brain.requests.length);
});

test("a repeat the planner declines to redo, saying so with NOT DONE, ends with its own words", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { brain, res } = await runOn(thread, DRAW, [{ text: "NOT DONE: 上次已经输入过 42 了，要再输入一次吗？" }]);
  assert.equal(brain.requests.length, 1);
  assert.equal(res.ok, false);
  assert.equal(res.text, "未完成：上次已经输入过 42 了，要再输入一次吗？");
});

test("repeating a request whose earlier run changed nothing (open an app, a question) keeps its one answer", async () => {
  const thread = new Thread();
  await runOn(thread, "打开计算器", [{ calls: [tc("o", "open_app", { app: "Calculator" })] }, { text: "计算器已打开。" }]);
  const { brain, res } = await runOn(thread, "打开计算器", [{ text: "计算器已经打开了。" }]);
  assert.ok(!userTexts(brain.requests[0]).some((t) => t.includes(REPEAT_NOTE)));
  assert.equal(brain.requests.length, 1);
  assert.equal(res.ok, true);
});

test("with the completion check off, a repeat is only marked", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const { brain, res } = await runOn(thread, DRAW, [{ text: "已输入好了 42。" }], { verify: false });
  assert.equal(brain.requests.length, 1);
  assert.equal(res.ok, true);
});

test("a repeat that ends not done asks the server to refund its calls (refund.js)", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  const posted = [];
  const account = { token: "t", api: { async call(method, path, { body } = {}) {
    if (method === "POST") { posted.push({ path, body }); return { refunded: 5.33, calls: 1 }; }
    return { account: {}, calls: [{ id: "osd-r1", outcome: "ok", credits: 5.33 }] };
  } } };
  const brain = new ScriptBrain([{ calls: [tc("o", "observe", { app: "Calculator" })] }, { text: "已输入好了 42。" }, { text: "已输入好了 42。" }]);
  brain.calls = ["osd-r1"];
  const finals = [];
  const run = new AgentRun({ id: "4f1c2d3e-0000-4000-8000-0000000000aa", instruction: DRAW, brain, rt: { ...rt(), account }, emit: (e) => e.type === "final" && finals.push(e), thread });
  const res = await run.start();
  assert.equal(res.ok, false);
  assert.deepEqual(posted, [{ path: "/api/openskydive/refund", body: { task: "4f1c2d3e-0000-4000-8000-0000000000aa", calls: ["osd-r1"] } }]);
  assert.equal(finals[0].billing.refunded, 5.33);
});
