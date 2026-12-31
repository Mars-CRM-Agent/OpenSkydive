// A run the user starts: real apps only, the front app read back, corrections taken back, and the picture of the main
// screen (src/agent/aim.js, aim-rules.js, projection.js dropDesk). Every app and window is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, text, call, finish, FakeExecutor } from "./fake-llm.js";
import { ChatBrain } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { Aim, aimRun } from "../src/agent/aim.js";
import { AppMemory } from "../src/apps/memory.js";
import { DESK_DROPPED, meta } from "../src/agent/projection.js";
import { transcript } from "../src/agent/observer.js";
import { Thread } from "../src/agent/thread.js";
import { onlyAsksScreen } from "../src/apps/words.js";
import { APPS, fakeDesk, inventory } from "./fake-apps.js";

const say = (s) => [text(s)];
const use = (name, args, id = "c1") => [call(0, { id, function: { name, arguments: JSON.stringify(args) } }), finish("tool_calls")];

async function go(turns, instruction, { spoken = false, desk = fakeDesk(), memory = new AppMemory(), front = true, thread = new Thread(), during, resize, os = "darwin", maximize, full = async () => ({ full: false, fills: false }) } = {}) {
  const llm = await fakeLLM(turns), logs = [], shown = [];
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log: (s) => logs.push(s) };
  const run = new AgentRun({ id: `r${Math.random()}`, instruction, brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit: () => {}, thread, context: spoken ? { input: "voice" } : undefined });
  const show = async (a) => { shown.push(a.id); if (front) desk.id = a.id; return { ok: front, now: front ? a.name : "Escrcpy", ms: 3, launched: !a.running }; };
  aimRun(run, { apps: inventory(), memory, os, ...(maximize && { maximize }), desk, show, has: async () => false, browser: async () => ({ app: "com.google.Chrome" }), resize: resize ?? (async () => "ok"), full });
  during?.(run, desk);
  const res = await run.start();
  llm.close();
  return { res, llm, logs, shown, desk, memory, run, thread };
}
const pictures = (req) => req.messages.filter((m) => Array.isArray(m.content) && m.content.some((c) => c.type === "image_url")).length;
const results = (req) => req.messages.filter((m) => m.role === "tool").map((m) => m.content).join("\n");

test("a spoken task starts with one picture of the main screen; a typed one has the list only", async () => {
  const a = await go([say("Orca is in front.")], "我现在屏幕上是什么", { spoken: true });
  assert.match(JSON.stringify(a.llm.requests[0].messages), /only asks what is on the screen: this list and this picture are that/);
  assert.equal(a.desk.pictures, 1); assert.equal(pictures(a.llm.requests[0]), 1);
  const b = await go([say("Orca is in front.")], "我现在屏幕上是什么");
  assert.equal(b.desk.pictures, 0); assert.equal(pictures(b.llm.requests[0]), 0);
  assert.match(JSON.stringify(b.llm.requests[0].messages), /Screen now: in front: com\.example\.orca/);
});

test("a second picture comes only when another app is in front, and replaces the first", async () => {
  const same = await go([use("observe", { app: "com.example.orca" }), use("observe", { app: "com.example.orca" }, "c2"), say("Done.")], "看看这个窗口写了什么", { spoken: true });
  assert.equal(same.desk.pictures, 1, "the same app stays in front");
  const moved = await go([use("activate_app", { app: "com.tencent.xinWeChat" }), use("observe", { app: "com.tencent.xinWeChat" }, "c2"), say("Done.")], "切到微信，再看看上面写了什么", { spoken: true });
  assert.equal(moved.desk.pictures, 2);
  assert.deepEqual(moved.llm.requests.map(pictures).slice(0, 3), [1, 1, 1], "never the old one beside the new one");
  assert.match(JSON.stringify(moved.llm.requests[1].messages), new RegExp(Buffer.from("shot 2").toString("base64")));
});

test("picture and window titles leave the conversation when the run ends, however it ends", async () => {
  for (const turns of [[say("Done.")], [{ status: 500 }]]) {
    const { thread } = await go(turns, "看看屏幕", { spoken: true }).catch((e) => { throw e; });
    const desk = thread.log.filter((m) => meta(m).kind === "desk");
    assert.ok(desk.length && desk.every((m) => m.content === DESK_DROPPED));
    assert.doesNotMatch(JSON.stringify(thread.log), /secret title|data:image/);
    assert.doesNotMatch(transcript(thread.log, 0, thread.log.length), /secret title|no longer kept/);
  }
});

test("no picture: the task goes on with the list, and says why in the log", async () => {
  const desk = fakeDesk(); desk.fail = true;
  const { res, llm, logs } = await go([say("Orca is in front.")], "我现在屏幕上是什么", { spoken: true, desk });
  assert.ok(res.ok); assert.equal(pictures(llm.requests[0]), 0);
  assert.ok(logs.some((l) => /picture of the main screen not sent: test/.test(l)));
  assert.ok(!logs.some((l) => /secret title/.test(l)), "no window title in the log");
});

test("app \"front\" in a call is the app the user has in front", async () => {
  const done = await go([use("press_key", { app: "front", key: "cmd+f" }), say("Done.")], "在这里搜索一下", { desk: fakeDesk("com.google.Chrome") });
  assert.match(results(done.llm.requests[1]), /^ok/m); assert.equal(done.memory.lastApp?.id, "com.google.Chrome");
});

test("a question about the screen changes nothing, and is not told how to make a window larger", async () => {
  const { llm } = await go([use("press_key", { app: "front", key: "ctrl+cmd+f" }), use("open_app", { app: "com.tencent.xinWeChat" }, "c2"), say("浏览器。")], "现在屏幕上是什么？", { desk: fakeDesk("com.google.Chrome") });
  assert.doesNotMatch(JSON.stringify(llm.requests[0].messages.filter((m) => m.role !== "system")), /ctrl\+cmd\+f|全屏/);
  assert.equal(results(llm.requests[2]).match(/only asks what is on the screen/g)?.length, 2);
  for (const s of ["我现在屏幕上是什么", "桌面上有哪些窗口", "What's on my screen right now?", "what apps are open now"]) assert.ok(onlyAsksScreen(s), s);
  for (const s of ["看看屏幕上有什么，然后打开微信", "屏幕上那个是什么，点一下", "把桌面上的什么都关掉", "what is on the screen? click it", "现在几点了"]) assert.ok(!onlyAsksScreen(s), s);
});

test("app=foreground, active and current resolve to the current front app without relaxing input checks", async () => {
  for (const alias of ["foreground", "Foreground", "active", "current"]) {
    const { llm } = await go([use("observe", { app: alias, screenshot: true }), say("PowerShell.")], "画面里有什么", { desk: fakeDesk("com.google.Chrome") });
    assert.doesNotMatch(results(llm.requests[1]), /no app here is/i, `observe(${alias}) should resolve to front app`);
    const blocked = await go([use("click", { app: alias, element: 1 }), say("Cannot.")], "画面里有什么", { desk: fakeDesk("com.google.Chrome") });
    assert.match(results(blocked.llm.requests[1]), /only asks what is on the screen/, `click(${alias}) is still checked by aim-rules`);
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
  assert.match(results(llm.requests[1]), /only send the command bar away/);
  const more = await go([use("press_key", { app: "com.example.orca", key: "cmd+h" }), say("好的。")], "你先退到一边去");
  assert.match(results(more.llm.requests[1]), /did not ask to hide or minimize Orca/);
});

test("a correction gives the command bar its size back before the planner starts", async () => {
  const memory = new AppMemory(), chrome = APPS()[1], sizes = [];
  memory.worked(chrome); memory.left(chrome); memory.changed({ kind: "bar", change: "larger", steps: 1, run: "before" });
  const { llm } = await go([say("好的。")], "不对，是浏览器全屏", { memory, desk: fakeDesk("com.google.Chrome"), resize: async (a) => { sizes.push(a); } });
  assert.deepEqual(sizes, [{ change: "smaller", steps: 1 }]);
  assert.match(JSON.stringify(llm.requests[0].messages), /Taken back before you start/);
  assert.equal(memory.changes.length, 0);
});

test("a planner that takes no pictures is asked again without one", async () => {
  const { res, llm, desk } = await go([{ status: 400 }, say("Orca is in front.")], "我现在屏幕上是什么", { spoken: true });
  assert.ok(res.ok, res.text); assert.equal(pictures(llm.requests.at(-1)), 0); assert.equal(desk.pictures, 1);
});

test("放大一点 is the window, not the page: a zoom key is refused until the window fills the screen", async () => {
  const memory = new AppMemory(), chrome = APPS()[1], at = { memory, desk: fakeDesk("com.google.Chrome") };
  memory.worked(chrome); memory.left(chrome);
  const zoom = (said, full) => go([use("press_key", { app: "browser", key: "cmd+=" }), use("press_key", { app: "com.google.Chrome", key: "cmd+=" }, "c2"), say("Done.")], said, { ...at, full: async () => ({ full, fills: full }) });
  assert.match(results((await zoom("放大一点，现在太小了", false)).llm.requests[2]), /about the window here, not the page in it.*ctrl\+cmd\+f/);
  assert.doesNotMatch(results((await zoom("放大一点，现在太小了", true)).llm.requests[2]), /about the window here/);
  assert.doesNotMatch(results((await zoom("网页的字太小了，放大一点", false)).llm.requests[2]), /about the window here/);
  const again = await go([use("press_key", { app: "com.google.Chrome", key: "ctrl+cmd+f" }), say("Done.")], "全屏", { ...at, full: async () => ({ full: true, fills: true }) });
  assert.match(results(again.llm.requests[1]), /already full screen, and this key would take it out/);
});

test("把欧卡全屏 names the app by sound: its full screen key goes through", async () => {
  const { llm } = await go([use("press_key", { app: "com.example.orca", key: "ctrl+cmd+f" }), say("Done.")], "把欧卡全屏", { desk: fakeDesk("com.google.Chrome") });
  assert.match(JSON.stringify(llm.requests[0].messages), /The user's \\"欧卡\\" is Orca/);
  assert.doesNotMatch(results(llm.requests[1]), /full screen is for/);
});

test("退出全屏 never quits an app", async () => {
  const { llm } = await go([use("quit_app", { app: "com.example.orca" }), say("好的。")], "不对，是浏览器全屏，你现在先退出一下全屏");
  assert.match(results(llm.requests[1]), /asked to leave full screen, not to quit Orca/);
});

test("Windows: win+up from the planner maximizes the window, and a window that stays small is a failure", async () => {
  for (const done of [true, false]) {
    const asked = [];
    const { llm, memory } = await go([use("press_key", { app: "com.example.orca", key: "win+up" }), say("Done.")], "把 Orca 放大，再看看里面写了什么", { os: "win32", maximize: async (a, on) => { asked.push([a.id, on]); return done; } });
    assert.deepEqual(asked, [["com.example.orca", true]]);
    assert.match(results(llm.requests[1]), done ? /^ok: the window of Orca fills the screen/m : /^failed: the window of Orca did not fill the screen/m);
    assert.equal(memory.changes.length, done ? 1 : 0, "only a real change can be taken back");
  }
});

test("a name no app has is asked about, never taken for the app in front", async () => {
  const key = (app) => use("press_key", { app, key: "ctrl+cmd+f" }), at = { desk: fakeDesk("com.google.Chrome") };
  const lost = await go([key("com.google.Chrome"), say("没找到。")], "巴朵米全屏。", at);
  assert.match(results(lost.llm.requests.at(-1)), /names an app, and Google Chrome is not it/);
  assert.doesNotMatch(JSON.stringify(lost.llm.requests[0].messages), /Words that name no app are about/);
  const ba = await go([key("com.example.orca"), say("Done.")], "巴欧卡全屏。", at);
  assert.equal(ba.run.aim.request.app.id, "com.example.orca", "把 heard as 巴");
  for (const s of ["现在全屏", "整个都全屏", "直接全屏"]) {
    const { llm, run } = await go([key("com.google.Chrome"), say("Done.")], s, at);
    assert.equal(run.aim.request, null, s); assert.doesNotMatch(results(llm.requests.at(-1)), /names an app/, s);
  }
});

test("a window's own full screen button is never clicked in an app the user did not name", async () => {
  const click = (app, args, id) => use("click", { app, ...args }, id), CR = "com.google.Chrome", at = (r, n) => results(r.llm.requests[n]);
  const dump = "\t0 standard window Blanket\n\t\t2 full screen button Description: full screen button\n\t\t3 button 全屏\n\t\t4 button 最大化, ID: Maximize\n\t\t5 button Maximize";
  const seen = { during: (run) => { run.rt.engine.x.dumps = new Map([[CR, dump]]); } };
  const MISS = /no app here is called "蓝鲸记账本", and the window of Google Chrome is not it\. Tell the user "蓝鲸记账本" was not found, and leave this window as it is\. Answer in the language of the user.s sentence$/gm;
  for (const element of [2, 4, 5]) {
    const r = await go([click(CR, { element }, "c1"), click(CR, { element }, "c2"), click(CR, { x: 1203, y: 16 }, "c3"), say("NOT DONE:")], "把蓝鲸记账本全屏", seen);
    assert.equal(at(r, 3).match(MISS)?.length, 3, `element ${element}: ${at(r, 3)}`);
    assert.equal(r.res.text, "未完成：没有找到“蓝鲸记账本”。", "a bare NOT DONE gets its reason");
  }
  const other = await go([click(CR, { element: 2 }, "c1"), click("com.example.orca", { element: 2 }, "c2"), say("好了。")], "把 Orca 全屏", seen);
  assert.match(at(other, 1), /asked for the window of Orca .*not of Google Chrome/);
  assert.match(at(other, 2), /^ok/m, "the click in Orca goes through");
  // A player's button on a page is refused once: the words may be about what the page shows.
  const live = await go([click(CR, { element: 3 }, "c1"), click(CR, { element: 3 }, "c2"), say("好了。")], "把直播间全屏", seen);
  assert.equal(at(live, 2).match(/no app here is called/g).length, 1); assert.match(at(live, 1), /click again/);
  for (const s of ["把视频全屏", "点一下 Chrome 的全屏按钮", "放大一点"]) assert.doesNotMatch(at(await go([click(CR, { element: 2 }, "c1"), say("好了。")], s, seen), 1), /no app here is called|asked for the window/, s);
});

test("Windows checks the Edge web alias against the real browser without bypassing the app gate", async () => {
  const app = { id: "msedge.exe", name: "Microsoft Edge", running: true };
  const aim = new Aim({}, { os: "win32", apps: { list: async () => aim.list }, memory: new AppMemory(), has: async () => false });
  aim.list = [app];
  const link = { app: "Edge", url: "https://example.com" };
  assert.equal(await aim.check("open_app", link), null);
  assert.match(await aim.check("open_app", { ...link, app: "FakeEdge" }), /no app here/);
  aim.list = [];
  assert.match(await aim.check("open_app", link), /no app here/);
});
