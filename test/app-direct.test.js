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
async function say(m, words, { ok = true } = {}) {
  const shown = [], undone = [];
  const run = appRun(m.runs, words, { os: "darwin", deps: { desk: fakeDesk(), browser: async () => ({ app: "com.google.Chrome" }), resize: async (a) => undone.push(a), show: async (a) => { shown.push(a.id); return { ok, now: ok ? a.name : "Escrcpy", ms: 2, launched: !a.running }; } } });
  await run?.closed;
  return { run, shown, undone, final: m.events.filter((e) => e.type === "final").at(-1) };
}

test("it brings the app up and says what the system shows", async () => {
  const m = manager();
  let r = await say(m, "切到欧卡");
  assert.deepEqual([r.shown, r.final.ok, r.final.text], [["com.example.orca"], true, "已切到Orca。"]);
  r = await say(m, "打开备忘录");
  assert.deepEqual([r.shown, r.final.text], [["com.apple.Notes"], "已打开备忘录。"]);
  r = await say(m, "切到微信", { ok: false });
  assert.deepEqual([r.final.ok, r.final.text], [false, "没能把微信切到最前面，现在最前面的是Escrcpy。"]);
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
