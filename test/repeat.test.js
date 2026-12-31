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
import { platform } from "../src/platform/index.js";
import { REPEAT_NOTE, REPEAT_PUSH, sameRequest, makes } from "../src/agent/repeat.js";
import { DIRECT_INSTRUCTION, heardByRun } from "../src/agent/audio-words.js";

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
  assert.equal(res.text, "这次任务没能完成。"); // the apps' existing words for an unfinished task, no new copy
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

test("repeating a request whose earlier run changed nothing (open an app, a question) keeps its one answer", async (t) => {
  // A fake launcher: this test used to start the real Calculator and bring it to the front (M5, 2026-12-25).
  const open = t.mock.method(platform, "openApp", async (app) => app);
  const thread = new Thread();
  await runOn(thread, "打开计算器", [{ calls: [tc("o", "open_app", { app: "Calculator" })] }, { text: "计算器已打开。" }]);
  // open_app starts it in the background, then the done run shows it in front (front.js showOpened).
  assert.deepEqual(open.mock.calls.map((c) => [c.arguments[0], !!c.arguments[1]?.front]), [["Calculator", false], ["Calculator", true]]);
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

// A retry after a run that did not finish is a plain follow-up: no note, no send-back.
// (Earlier runs' messages stay in the log: only this run's instruction and its send-backs count.)
const plain = (brain) => {
  assert.ok(!lastUser(brain.requests[0]).includes(REPEAT_NOTE));
  assert.ok(!brain.requests.slice(1).some((req) => lastUser(req) === REPEAT_PUSH));
};

test("a retry after a run that ended not done gets no note and is not sent back", async () => {
  const thread = new Thread();
  const first = await runOn(thread, DRAW, [{ calls: [tc("t", "type_text", { app: "Calculator", text: "4" })] }, { text: "NOT DONE: 只输入了 4。" }]);
  assert.equal(first.res.ok, false);
  const { brain, res } = await runOn(thread, DRAW, [{ text: "计算器里现在是 42。" }]);
  plain(brain);
  assert.equal(brain.requests.length, 1);
  assert.equal(res.ok, true);
});

test("a retry after a run the user stopped gets no note and is not sent back", async () => {
  const thread = new Thread();
  let run;
  const brain1 = new ScriptBrain([() => { run.stop(); return { calls: [tc("t", "type_text", { app: "Calculator", text: "42" })] }; }]);
  run = new AgentRun({ id: "rs", instruction: DRAW, brain: brain1, rt: rt(), emit() {}, thread });
  assert.equal((await run.start()).state, "stopped");
  const { brain, res } = await runOn(thread, DRAW, [{ text: "计算器里现在是 42。" }]);
  plain(brain);
  assert.equal(res.ok, true);
});

test("the newest run with the words decides: done, then failed, then asked again is a retry", async () => {
  const thread = new Thread();
  await doneOnce(thread);
  await runOn(thread, DRAW, [{ text: "NOT DONE: 计算器没有响应。" }]);
  const { brain } = await runOn(thread, DRAW, [{ text: "计算器里现在是 42。" }]);
  plain(brain);
});

test("a setting asked again is no repeat: dark mode and similar state changes make no content", async () => {
  assert.equal(makes("system_appearance", { mode: "dark" }), false);
  assert.equal(makes("reminders", { action: "complete" }), false);
  assert.equal(makes("reminders", { action: "add" }), true);
  assert.equal(makes("textedit", { action: "write_document" }), true);
  const thread = new Thread();
  thread.asked.add("打开深色模式", { ok: true, made: new Set() }); // what a system_appearance run records
  const { brain, res } = await runOn(thread, "打开深色模式", [{ text: "已经是深色模式了。" }]);
  plain(brain);
  assert.equal(res.ok, true);
});

test("a volume set by clicks and keys, asked again when already at 50%, ends done at once", async () => {
  const thread = new Thread();
  await runOn(thread, "把音量调到 50%", [{ calls: [tc("c", "click", { app: "Calculator", element: 1 }), tc("k", "press_key", { app: "Calculator", key: "up" })] }, { text: "音量已调到 50%。" }]);
  const { brain, res } = await runOn(thread, "把音量调到 50%", [{ text: "音量已经是 50% 了。" }]);
  plain(brain);
  assert.equal(brain.requests.length, 1);
  assert.equal(res.ok, true);
});

test("an English repeat that ends not done uses the apps' English words", async () => {
  const thread = new Thread();
  const say = "Type 42 in Calculator";
  await runOn(thread, say, [{ calls: [tc("t", "type_text", { app: "Calculator", text: "42" })] }, { text: "Typed 42." }]);
  const { res } = await runOn(thread, say, [{ text: "42 is typed." }]);
  assert.equal(res.ok, false);
  assert.equal(res.text, "This task could not be finished.");
});

// A voice-direct run starts with the same placeholder every time; its words are what was heard (audio-words.js).
async function speakOn(thread, words, replies) {
  const brain = new ScriptBrain(replies);
  const run = new AgentRun({ id: `v${thread.log.length}`, instruction: DIRECT_INSTRUCTION, brain, rt: rt(), emit() {}, thread });
  heardByRun(run, words);
  return { res: await run.start(), brain };
}
const spokenOnce = (thread) => speakOn(thread, DRAW, [{ calls: [tc("t", "type_text", { app: "Calculator", text: "42" })] }, { text: "已输入 42。" }]);

test("a new spoken task after one that typed is no repeat", async () => {
  const thread = new Thread();
  await spokenOnce(thread);
  const { brain, res } = await speakOn(thread, "看看计算器", [{ calls: [tc("o", "observe", { app: "Calculator" })] }, { text: "计算器显示 42。" }]);
  assert.ok(!userTexts(brain.requests[0]).some((t) => t.includes(REPEAT_NOTE)));
  assert.ok(!brain.requests.some((r) => userTexts(r).includes(REPEAT_PUSH)));
  assert.equal(res.ok, true);
  assert.equal(res.text, "计算器显示 42。");
});

test("the same task spoken again and not done again is still sent back", async () => {
  const thread = new Thread();
  await spokenOnce(thread);
  const { brain, res } = await speakOn(thread, `${DRAW}。`, [{ calls: [tc("o", "observe", { app: "Calculator" })] }, { text: "已经输入好了 42。" }, { text: "已经输入好了。" }]);
  assert.ok(brain.requests.some((r) => userTexts(r).includes(REPEAT_PUSH)));
  assert.equal(res.ok, false);
});
