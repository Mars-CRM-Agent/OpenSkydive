// A run the user starts: real apps only, the front app read back, corrections taken back, and what is on
// the screen (src/agent/aim.js, aim-rules.js, projection.js dropDesk). Every app and window is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, text, call, finish, FakeExecutor } from "./fake-llm.js";
import { ChatBrain } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { aimRun } from "../src/agent/aim.js";
import { AppMemory } from "../src/apps/memory.js";
import { DESK_DROPPED, meta } from "../src/agent/projection.js";
import { transcript } from "../src/agent/observer.js";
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

test("a task starts with what is on the screen, and hears of it again only when another app is in front", async () => {
  const same = await go([use("observe", { app: "com.example.orca" }), use("observe", { app: "com.example.orca" }, "c2"), say("Done.")], "看看这个窗口写了什么");
  assert.equal(same.desk.looks, 1); assert.match(JSON.stringify(same.llm.requests[0].messages), /Screen now: in front: com\.example\.orca/);
  const moved = await go([use("activate_app", { app: "com.tencent.xinWeChat" }), use("observe", { app: "com.tencent.xinWeChat" }, "c2"), say("Done.")], "切到微信，再看看上面写了什么");
  const now = JSON.stringify(moved.llm.requests[1].messages);
  assert.match(now, /in front: com\.tencent\.xinWeChat/); assert.doesNotMatch(now, /in front: com\.example\.orca/, "never the old list beside the new one");
});

test("window titles leave the conversation when the run ends, however it ends", async () => {
  for (const turns of [[say("Done.")], [{ status: 500 }]]) {
    const { thread } = await go(turns, "看看屏幕").catch((e) => { throw e; });
    const desk = thread.log.filter((m) => meta(m).kind === "desk");
    assert.ok(desk.length && desk.every((m) => m.content === DESK_DROPPED));
    assert.doesNotMatch(JSON.stringify(thread.log), /secret title|data:image/);
    assert.doesNotMatch(transcript(thread.log, 0, thread.log.length), /secret title|no longer kept/);
  }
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
  assert.match(results(llm.requests[1]), /^error: 微信 did not come to the front; Escrcpy is in front/m);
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
