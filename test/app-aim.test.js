// A run the user starts: real apps only, the front app read back, and corrections taken back
// (src/agent/aim.js, aim-rules.js). Every app and window is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, text, call, finish, FakeExecutor } from "./fake-llm.js";
import { ChatBrain } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { aimRun } from "../src/agent/aim.js";
import { AppMemory } from "../src/apps/memory.js";
import { Thread } from "../src/agent/thread.js";
import { APPS, fakeDesk, inventory } from "./fake-apps.js";

const say = (s) => [text(s)];
const use = (name, args, id = "c1") => [call(0, { id, function: { name, arguments: JSON.stringify(args) } }), finish("tool_calls")];

async function go(turns, instruction, { desk = fakeDesk(), memory = new AppMemory(), front = true, thread = new Thread(), during, resize } = {}) {
  const llm = await fakeLLM(turns), logs = [], shown = [];
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log: (s) => logs.push(s) };
  const run = new AgentRun({ id: `r${Math.random()}`, instruction, brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit: () => {}, thread });
  const show = async (a) => { shown.push(a.id); if (front) desk.id = a.id; return { ok: front, now: front ? a.name : "Escrcpy", ms: 3, launched: !a.running }; };
  aimRun(run, { apps: inventory(), memory, os: "darwin", desk, show, has: async () => false, browser: async () => ({ app: "com.google.Chrome" }), resize: resize ?? (async () => "ok") });
  during?.(run, desk);
  const res = await run.start();
  llm.close();
  return { res, llm, logs, shown, desk, memory, run, thread };
}
const results = (req) => req.messages.filter((m) => m.role === "tool").map((m) => m.content).join("\n");

test("the planner is never told which app is in front or running, only the one the words name", async () => {
  const seen = (llm) => JSON.stringify(llm.requests.map((r) => r.messages.filter((m) => m.role !== "system")));
  const none = await go([say("Done.")], "看看这个窗口写了什么", { desk: fakeDesk("org.example.escrcpy") });
  assert.match(seen(none.llm), /the app the user has in front: use app \\"front\\"/);
  assert.doesNotMatch(seen(none.llm), /escrcpy|xinWeChat|Chrome|Orca/i);
  const named = await go([say("Done.")], "切到微信看看");
  assert.match(seen(named.llm), /com\.tencent\.xinWeChat/); assert.doesNotMatch(seen(named.llm), /escrcpy|Chrome|Orca/i);
});

test("app \"front\" in a call is the app the user has in front", async () => {
  const done = await go([use("press_key", { app: "front", key: "cmd+f" }), say("Done.")], "在这里搜索一下", { desk: fakeDesk("com.google.Chrome") });
  assert.match(results(done.llm.requests[1]), /^ok/m);
  assert.equal(done.memory.lastApp?.id, "com.google.Chrome");
  const full = await go([use("press_key", { app: "com.example.orca", key: "ctrl+cmd+f" }), say("Done.")], "放大一点，现在太小了", { desk: fakeDesk("org.example.escrcpy") });
  assert.match(results(full.llm.requests[1]), /full screen is for the app the user has in front \(front\)/);
  assert.doesNotMatch(results(full.llm.requests[1]), /escrcpy/i);
});

test("a made-up app id gets the real one, and nothing is opened", async () => {
  const { llm, shown } = await go([use("activate_app", { app: "com.electron.orca" }), use("activate_app", { app: "com.example.orca" }, "c2"), say("Orca is in front.")], "切到欧卡看看");
  assert.match(results(llm.requests[1]), /The real one is Orca \(com\.example\.orca\)/);
  assert.deepEqual(shown, ["com.example.orca"]);
});

test("another app than the one named is refused, and so is a guessed website", async () => {
  const wrong = await go([use("activate_app", { app: "org.example.escrcpy" }), say("Done.")], "切到欧卡");
  assert.match(results(wrong.llm.requests[1]), /the user asked for "欧卡", which is Orca/);
  assert.deepEqual(wrong.shown, ["com.example.orca"], "the run brings up what was asked for before it ends");
  const web = await go([use("open_app", { app: "browser", url: "https://orca.example" }), say("没找到。")], "打开飞猪旅行");
  assert.match(results(web.llm.requests[1]), /do not guess a website|was not found/);
});

test("an app that did not come to the front is never told as done", async () => {
  const { res, llm } = await go([use("activate_app", { app: "com.tencent.xinWeChat" }), say("已切到微信。")], "切到微信", { front: false });
  assert.match(results(llm.requests[1]), /^error: 微信 did not come to the front; another app is still there/m);
  assert.equal(res.ok, false); assert.match(res.text, /没能把微信切到最前面/);
});

test("放大一点 after work in the browser means the browser, not the command bar", async () => {
  const memory = new AppMemory(), chrome = APPS()[1];
  memory.worked(chrome); memory.left(chrome);
  const { llm } = await go([use("resize_bar", { change: "larger" }), say("Done.")], "放大一点，现在太小了", { memory, desk: fakeDesk("com.google.Chrome") });
  assert.match(JSON.stringify(llm.requests[0].messages), /Words that name no app are about Google Chrome/);
  assert.match(results(llm.requests[1]), /they mean Google Chrome \(com\.google\.Chrome\)/);
});

test("退下 does not hide the user's app", async () => {
  const { llm } = await go([use("press_key", { app: "com.example.orca", key: "cmd+h" }), say("好的。")], "退下");
  assert.match(results(llm.requests[1]), /did not ask to hide or minimize Orca/);
});

test("a correction gives the command bar its size back before the planner starts", async () => {
  const memory = new AppMemory(), chrome = APPS()[1], sizes = [];
  memory.worked(chrome); memory.left(chrome); memory.changed({ kind: "bar", change: "larger", steps: 1, run: "before" });
  const { llm } = await go([say("好的。")], "不对，是浏览器全屏", { memory, desk: fakeDesk("com.google.Chrome"), resize: async (a) => { sizes.push(a); } });
  assert.deepEqual(sizes, [{ change: "smaller", steps: 1 }]);
  assert.match(JSON.stringify(llm.requests[0].messages), /Taken back before you start/);
  assert.equal(memory.changes.length, 0);
});
