// "切到 Orca" and nothing else is done by the program, with no planner (src/agent/direct.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerTo, appRun, directTarget } from "../src/agent/direct.js";
import { AppMemory } from "../src/apps/memory.js";
import { Thread } from "../src/agent/thread.js";
import { app, APPS, fakeDesk, inventory } from "./fake-apps.js";

function manager(list = APPS()) {
  const events = [], thread = new Thread();
  return { events, runs: { rt: { run: (fn) => fn(), apps: inventory(list), log() {} }, appMemory: new AppMemory(), threads: { pick: () => thread }, runs: new Map(), active: null, publish: (e) => events.push(e), start: (t) => { events.push({ type: "next", t }); } } };
}
async function say(m, words, { ok = true, fill = true, front } = {}) {
  const shown = [], undone = [], filled = [], keys = [];
  const run = appRun(m.runs, words, { os: "darwin", deps: { desk: fakeDesk(front), browser: async () => ({ app: "com.google.Chrome" }), resize: async (a) => undone.push(a), full: async () => ({ full: false, fills: false }), back: { leave: async (id) => { undone.push(id); return true; } }, fill: async (a) => { filled.push(a.id); return { ok: !!fill, key: "f11", ...(fill === "already" && { already: true }) }; }, show: async (a) => { shown.push(a.id); return { ok, now: ok ? a.name : "Escrcpy", ms: 2, launched: !a.running }; } } });
  if (run) run.aim.press = () => async (id, key) => { keys.push(`${id} ${key}`); };
  await run?.closed;
  return { run, shown, undone, filled, keys, final: m.events.filter((e) => e.type === "final").at(-1) };
}

test("it brings the app up and says what the system shows", async () => {
  const m = manager();
  let r = await say(m, "切到欧卡");
  assert.deepEqual([r.shown, r.final.ok, r.final.text], [["com.example.orca"], true, "已切到Orca。"]);
  r = await say(m, "打开备忘录");
  assert.deepEqual([r.shown, r.final.text], [["com.apple.Notes"], "已打开备忘录。"]);
  r = await say(m, "切到微信", { ok: false });
  assert.deepEqual([r.final.ok, r.final.text], [false, "没能把微信切到最前面。"]);
});

test("the same name finds the same app the sixth time", async () => {
  const m = manager();
  for (const words of ["打开欧卡", "切到微信", "切到欧卡", "打开备忘录", "切到谷歌浏览器", "把欧卡切到前台"]) await say(m, words);
  assert.deepEqual((await say(m, "切到欧卡")).shown, ["com.example.orca"]);
});

test("after a correction the wrong app is out, for that name and from then on", async () => {
  const m = manager([app("com.a.aoka", "奥卡影音", { running: true }), ...APPS().slice(1), app("com.b.okar", "Okar", { running: true })]);
  m.runs.appMemory.picked("奥卡", m.runs.rt.apps.known[0]);
  const r = await say(m, "不是，我说的是 Okar");
  assert.deepEqual(r.shown, ["com.b.okar"]);
  assert.ok(!(await say(m, "切到奥卡")).shown.includes("com.a.aoka"));
});

test("two apps fit: one question with their names, and the answer picks one", async () => {
  const m = manager([app("com.a.studio", "Studio One"), app("com.b.studio", "Studio Two"), ...APPS()]);
  const q = await say(m, "打开 Studio");
  assert.deepEqual(q.shown, []); assert.equal(q.final.text, "你说的是Studio One还是Studio Two？");
  assert.deepEqual((await say(m, "第二个")).shown, ["com.b.studio"]);
});

test("everything else needs a planner", () => {
  const list = APPS(), memory = new AppMemory();
  for (const s of ["打开飞猪旅行", "打开微信给妈妈发消息", "打开抖音官网", "今天天气怎么样"]) assert.equal(directTarget(s, list, memory, "darwin"), null, s);
  assert.equal(directTarget("打开钟端", list, memory, "darwin"), null, "a misheard word opens no terminal");
  assert.equal(answerTo("Studio", null, "darwin"), null);
});

test("an app's full screen is done by the program and said only when it is there", async () => {
  const m = manager();
  let r = await say(m, "把欧卡全屏");
  assert.deepEqual([r.shown, r.filled, r.final.text], [["com.example.orca"], ["com.example.orca"], "已把Orca全屏。"]);
  assert.deepEqual(m.runs.appMemory.changes.map((c) => [c.kind, c.app.id]), [["full", "com.example.orca"]]);
  r = await say(m, "不对，是浏览器全屏，你现在先退出一下，全屏。");
  assert.deepEqual(r.undone, ["com.example.orca"]);
  assert.deepEqual([r.shown.at(-1), r.filled, r.final.text], ["com.google.Chrome", ["com.google.Chrome"], "已把Google Chrome全屏。"]);
  assert.deepEqual(m.runs.appMemory.changes.map((c) => c.app.id), ["com.google.Chrome"], "the first change is taken back, not kept");
  r = await say(m, "把欧卡全屏", { fill: false });
  assert.deepEqual([r.shown, r.final.ok, r.final.text], [["com.example.orca"], false, "没能把Orca全屏。"], "欧卡 still means Orca after the correction");
  assert.equal(directTarget("把终端全屏", APPS(), new AppMemory(), "darwin"), null);
});

test("退下 touches no app and no command bar", async () => {
  const r = await say(manager(), "退下吧");
  assert.deepEqual([r.shown, r.filled, r.undone, r.final.ok, r.final.text, r.final.tool_calls], [[], [], [], true, "好的。", 0]);
});

test("\"放大一点\" with no name fills the window of the app last worked in, or the one in front", async () => {
  let m = manager();
  await say(m, "打开谷歌浏览器");
  const front = "com.google.Chrome";
  let r = await say(m, "放大一点，现在太小了", { front });
  assert.deepEqual([r.filled, r.final.ok, r.final.text], [["com.google.Chrome"], true, "已把Google Chrome全屏。"]);
  for (const s of ["全屏", "再放大一点", "把它放大", "make it bigger", "Full screen, please"]) assert.deepEqual((await say(m, s, { front })).filled, ["com.google.Chrome"], s);
  r = await say(m, "放大一点", { fill: "already", front });
  assert.deepEqual([r.keys, r.final.text], [["com.google.Chrome cmd+="], "Google Chrome已经是全屏，我把网页放大了一级。"]);
  r = await say(m, "全屏", { fill: "already", front });
  assert.deepEqual([r.keys, r.final.text], [[], "已把Google Chrome全屏。"]);
  assert.deepEqual((await say(m, "全屏")).filled, ["com.example.orca"], "the user has moved to another app");
  assert.equal((await say(m, "全屏", { front: "com.apple.Terminal" })).final.ok, false, "never a terminal");
  m = manager();
  assert.deepEqual((await say(m, "放大一点")).filled, ["com.example.orca"], "nothing done yet: the app in front");
  m.runs.appMemory.changed({ kind: "bar", change: "larger", steps: 1, run: "x" });
  assert.equal((await say(m, "再放大一点")).run, null, "after the command bar's size the planner decides");
});

test("size words about something else go to the planner", () => {
  for (const s of ["把字放大一点", "把命令栏放大一点", "把这张图片放大", "网页放大到 150%", "把音量调大一点", "大一点", "退出全屏", "全屏播放这个视频", "放大一点然后截图", "不对，放大一点"]) assert.equal(directTarget(s, APPS(), new AppMemory(), "darwin")?.focus, undefined, s);
});
