import { test } from "node:test";
import assert from "node:assert/strict";
import { EarlyActions, leadApp, lastIntent } from "../src/agent/early.js";
import { withContext } from "../src/agent/thread.js";

const none = () => null;

test("the lead clause of a take names the app to open early", () => {
  const app = (t, os = "darwin", installed = none) => leadApp(t, os, installed)?.app ?? null;
  assert.equal(app("打开相册，删除重复的照片"), "Photos");
  assert.equal(app("打开相册"), "Photos");
  assert.equal(app("打开相册删除重复"), "Photos"); // a streaming partial has no punctuation yet
  assert.equal(app("请帮我打开备忘录"), "Notes");
  assert.equal(app("Open Notes and write a reminder"), "Notes");
  assert.equal(app("open photos"), "Photos");
  assert.equal(app("打开 Pinterest，搜索室内设计"), null); // no app of that name
  assert.equal(app("打开 Pinterest，搜索", "darwin", (n) => (n.toLowerCase() === "pinterest" ? "Pinterest" : null)), "Pinterest");
  assert.equal(app("打开 Mars 的设置页面"), null);
  assert.equal(app("我等下打开相册看看"), null); // not said to the agent as a command
  assert.equal(app("删除重复的照片"), null);
  assert.equal(app("打开相"), null);
  assert.equal(app("打开记事本", "win32"), "Notepad");
  assert.equal(app("打开相册", "win32"), "Photos");
});

test("a take that takes its words back keeps only what follows", () => {
  assert.equal(lastIntent("打开相册，不对，打开备忘录"), "打开备忘录");
  assert.equal(leadApp("打开相册，不对，打开备忘录", "darwin", none).app, "Notes");
  assert.equal(leadApp("打开相册，算了", "darwin", none), null);
  assert.equal(leadApp("打开备忘录，把字体改成红色", "darwin", none).app, "Notes"); // 改成 is not a retraction
});

function fakeRuntime({ running = [] } = {}) {
  const calls = [];
  const rt = {
    log: () => {},
    run: (fn) => fn(),
    engine: {
      x: { client: { call: async (_op, { app }) => ({ pid: running.includes(app) ? 1 : 0 }) }, ax: async () => "" },
      plan: async (plan) => { calls.push(["quit", plan.app]); return { ok: true }; },
    },
  };
  return { rt, calls };
}

test("partials open the app once; a change of mind quits what was opened and opens the new one", async () => {
  const { rt, calls } = fakeRuntime();
  let t = 0;
  const early = new EarlyActions(rt, { os: "darwin", installed: none, stableMs: 0, launch: async (app) => calls.push(["open", app]), now: () => t });
  assert.equal(await early.heard("a", "打开"), null);
  assert.deepEqual(await early.heard("a", "打开相册"), { app: "Photos" });
  assert.deepEqual(await early.heard("a", "打开相册，删除"), { app: "Photos" });
  assert.deepEqual(calls, [["open", "Photos"]]);
  assert.deepEqual(await early.heard("a", "打开相册，不对，打开备忘录"), { app: "Notes" });
  assert.deepEqual(calls, [["open", "Photos"], ["quit", "Photos"], ["open", "Notes"]]);
  // The intent check passes the take without a model; the run is told and claims the action.
  assert.ok(early.matching("打开备忘录，写一条提醒"));
  const context = early.into("打开备忘录，写一条提醒", { app_name: "Finder" });
  assert.equal(context.early, "Notes");
  assert.match(withContext("打开备忘录，写一条提醒", context), /Already done while the user was speaking: Notes was opened/);
  assert.equal(early.matching("打开备忘录"), null);
  t += 1;
});

test("an app that was already running is never quit, and a dropped take undoes its action", async () => {
  const { rt, calls } = fakeRuntime({ running: ["Photos"] });
  const early = new EarlyActions(rt, { os: "darwin", installed: none, stableMs: 0, launch: async (app) => calls.push(["open", app]) });
  await early.heard("b", "打开相册");
  await early.undo("b", "dropped");
  assert.deepEqual(calls, [["open", "Photos"]]);
  await early.heard("c", "打开备忘录");
  await early.undo("c", "dropped");
  assert.deepEqual(calls.slice(1), [["open", "Notes"], ["quit", "Notes"]]);
  assert.equal(early.matching("打开备忘录"), null);
});

test("old actions are not claimed by a later run", async () => {
  const { rt } = fakeRuntime();
  let t = 0;
  const early = new EarlyActions(rt, { os: "darwin", installed: none, stableMs: 0, launch: async () => {}, now: () => t });
  await early.heard("d", "打开计算器");
  t = 61_000;
  assert.equal(early.matching("打开计算器"), null);
});
