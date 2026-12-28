// A spoken run with both rules in place, put together as runs.js does: its steps show in front (stage.js, steer.js), only
// the app the user named is brought there, and each change of the front brings one more picture of the main screen
// (aim.js). The desktop and its apps are made up: nothing real is read, raised or opened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc, gate } from "./fake-brain.js";
import { fakeDesk, inventory } from "./fake-apps.js";
import { AgentRun } from "../src/agent/loop.js";
import { aimRun } from "../src/agent/aim.js";
import { steerRun, voiceStart } from "../src/agent/steer.js";
import { AppMemory } from "../src/apps/memory.js";
import { Thread } from "../src/agent/thread.js";
import { Engine } from "../src/engine.js";

const ORCA = "com.example.orca", WECHAT = "com.tencent.xinWeChat", CHROME = "com.google.Chrome", VOICE = { input: "voice" };
const look = (id, app) => ({ calls: [tc(id, "observe", { app, screenshot: true })] });

function voiceRun(turns, instruction, context = VOICE) {
  const desk = fakeDesk(), raised = [], planner = new ScriptBrain(turns);
  const stage = { front: async () => ({ name: desk.id, bundle: desk.id }), raise: async (app) => { raised.push(app); desk.id = app; }, highRisk: async () => null, resolve: async (_, app) => app, settle: async () => {}, log() {} };
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r1", instruction, brain: planner, rt, emit: () => {}, thread: new Thread(), context });
  aimRun(run, { apps: inventory(), memory: new AppMemory(), os: "darwin", desk, show: async (a) => { desk.id = a.id; return { ok: true, now: a.name, ms: 1 }; }, has: async () => false, browser: async () => ({ app: CHROME }), full: async () => ({ full: false, fills: false }) });
  voiceStart(run, context, stage);
  return { run, desk, raised, planner, stage };
}

test("each app a spoken step shows in front brings one more picture, and steps in the same app none", async () => {
  const v = voiceRun([look("a", ORCA), look("b", WECHAT), look("c", WECHAT), { text: "Read." }], "看看这几个窗口写了什么");
  await v.run.start();
  assert.deepEqual(v.raised, [WECHAT], "the first app was in front already");
  assert.equal(v.desk.pictures, 2, "one at the start, one for the other app");
  const sent = v.planner.requests.map((q) => JSON.stringify(q.messages).includes(Buffer.from("shot 2").toString("base64")));
  assert.deepEqual(sent.slice(0, 4), [false, false, true, true], "the second picture goes with the very next request");
});

test("a typed run raises nothing and takes no picture", async () => {
  const v = voiceRun([look("a", WECHAT), { text: "Read." }], "看看微信写了什么", {});
  await v.run.start();
  assert.deepEqual(v.raised, []); assert.equal(v.desk.pictures, 0);
});

test("an app the user did not name is refused before it could come to the front", async () => {
  const v = voiceRun([{ calls: [tc("a", "open_app", { app: CHROME })] }, { text: "NOT DONE: no." }], "打开微信");
  await v.run.start();
  assert.ok(!v.raised.includes(CHROME), `raised: ${v.raised}`);
});

test("a spoken addition still waits for the next turn, with the app it names and without a new picture", async () => {
  const hold = gate(), asked = gate();
  const v = voiceRun([async () => { asked.open(); await hold.p; return look("a", ORCA); }, look("b", ORCA), { text: "Both read." }], "看看这个窗口写了什么");
  const done = v.run.start();
  await asked.p;
  steerRun(v.run, "再看看标题", VOICE, v.stage);
  hold.open();
  await done;
  assert.ok(v.planner.requests[1].messages.some((m) => m.role === "tool"), "the turn under way was kept");
  assert.ok(v.planner.requests[1].messages.some((m) => m.role === "user" && String(m.content).includes("再看看标题")));
  assert.equal(v.desk.pictures, 1);
});

test("a spoken sentence to a typed run shows it in front and gives it a picture; the check still comes first", async () => {
  const hold = gate(), asked = gate();
  const v = voiceRun([async () => { asked.open(); await hold.p; return look("a", ORCA); }, { calls: [tc("b", "open_app", { app: CHROME })] }, { text: "NOT DONE: no." }], "看看这个窗口写了什么", {});
  const done = v.run.start();
  await asked.p;
  assert.equal(v.desk.pictures, 0);
  steerRun(v.run, "打开微信", VOICE, v.stage);
  hold.open();
  await done;
  assert.equal(v.desk.pictures >= 1, true);
  assert.ok(!v.raised.includes(CHROME), `raised: ${v.raised}`);
});

// "把蓝鲸记账本全屏" with no such app: the planner looked at another app first, and the stage raised it over the user's
// window (Windows, 2026-12-28). A look at an app the user did not name stays in the background.
test("a look at another app than the one named is read in the background; a look at the named app shows it", async () => {
  const v = voiceRun([look("a", WECHAT), { text: "NOT DONE: not found." }], "把蓝鲸记账本全屏");
  await v.run.start();
  assert.deepEqual(v.raised, []); assert.equal(v.desk.pictures, 1, "only the one at the start");
  const w = voiceRun([look("a", CHROME), look("b", WECHAT), { text: "Read." }], "切到微信，看看写了什么");
  await w.run.start();
  assert.deepEqual(w.raised, [WECHAT], "Chrome was only read; WeChat, the app named, came up");
});

test("acting on the app named still brings it to the front first, and a run that names no app is as before", async () => {
  const v = voiceRun([{ calls: [tc("a", "click", { app: WECHAT, x: 10, y: 10 })] }, { text: "Done." }], "切到微信，点一下");
  await v.run.start();
  assert.deepEqual(v.raised, [WECHAT]);
  const w = voiceRun([look("a", WECHAT), { text: "Read." }], "看看这几个窗口写了什么");
  await w.run.start();
  assert.deepEqual(w.raised, [WECHAT]);
});

test("a refusal that has the planner answer the user asks for the language of the user's sentence", async () => {
  const v = voiceRun([look("a", "com.example.bluewhale"), { text: "未完成：没有找到。" }], "把蓝鲸记账本全屏");
  await v.run.start();
  const told = v.planner.requests[1].messages.filter((m) => m.role === "tool").map((m) => String(m.content)).join("\n");
  assert.match(told, /Tell the user[^\n]*Answer in the language of the user's sentence/);
});
