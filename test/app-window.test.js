// Windows of an app: brought up until it is really there, full screen read before it is changed (src/apps/show.js,
// full.js, undo.js, words.js). Every app and window is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { showApp } from "../src/apps/show.js";
import { fullState } from "../src/apps/full.js";
import { isZoomKey, leaveFull } from "../src/apps/undo.js";
import { LEAVE_FULL, aboutPage, asksQuit, wantsBigger, windowRequest } from "../src/apps/words.js";
import { APPS } from "./fake-apps.js";

const clock = () => { let t = 0; return { now: () => t, sleep: async (ms) => { t += ms; } }; };

test("an app that is slow to start is raised until it is in front, not a fixed number of times", async () => {
  const c = clock(), up = { running: true, front: false, onscreen: 1, minimized: 0, frontName: "Other" };
  let raises = 0;
  const deps = { open: async () => {}, state: async () => (c.now() < 3000 ? { ...up, onscreen: 0 } : up), raise: async () => { raises++; return c.now() < 5000 ? up : { ...up, front: true }; } };
  const r = await showApp(APPS()[3], { os: "darwin", deps: { ...deps, state: async () => (c.now() > 5700 ? { ...up, front: true } : up) }, ...c });
  assert.equal(r.ok, true); assert.ok(raises > 4, `${raises} raises`);
  const never = await showApp(APPS()[3], { os: "darwin", deps: { ...deps, raise: async () => up }, ...clock() });
  assert.deepEqual([never.ok, never.now], [false, "Other"]);
});

test("full screen and maximized are told apart, on the screen the window is on", async () => {
  const [orca] = APPS(), screens = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: 0, width: 2560, height: 1440 }];
  const at = (w) => fullState(orca, { os: "win32", list: async () => ({ screens, apps: [{ id: orca.id, windows: [{ min: false, cloaked: false, ...w }] }] }) });
  assert.deepEqual(await at({ x: 1920, y: 0, width: 2560, height: 1440 }), { full: true, fills: true });
  assert.deepEqual(await at({ x: -7, y: 0, width: 1934, height: 1032 }), { full: false, fills: true });
  assert.deepEqual(await at({ x: 1920, y: 0, width: 1920, height: 1080 }), { full: false, fills: false });
  assert.equal(await at({ x: 0, y: 0, width: 10, height: 10, min: true }), null);
  assert.deepEqual(await fullState(orca, { os: "darwin", state: async () => ({ running: true, windows: 1, full: true }) }), { full: true, fills: true });
});

test("leaving full screen touches only the apps that are full screen", async () => {
  const [orca, chrome] = APPS(), pressed = [], left = [], full = async (a) => ({ full: a === orca });
  assert.equal((await leaveFull([orca, chrome], { os: "win32", full, pressKey: async (...a) => { pressed.push(a); } })).length, 1);
  assert.deepEqual(pressed, [[orca.id, "f11"]]);
  await leaveFull([orca, chrome], { os: "darwin", full, leave: async (id) => { left.push(id); return true; } });
  assert.deepEqual(left, [orca.id]);
});

test("words about a window, its page, leaving full screen and quitting", () => {
  for (const [said, name] of [["把左卡全屏", "左卡"], ["微信最大化", "微信"], ["make Orca full screen", "Orca"], ["把 Orca 切成全屏", "Orca"], ["不对，是浏览器全屏，你先退出一下全屏", "浏览器"]]) assert.equal(windowRequest(said)?.name, name, said);
  for (const said of ["全屏", "放大一点，现在太小了", "退出全屏", "把这个窗口放大", "把视频全屏播放", "把字放大"]) assert.equal(windowRequest(said), null, said);
  assert.ok(wantsBigger("放大一点，现在太小了")); assert.ok(!wantsBigger("退出全屏"));
  assert.ok(LEAVE_FULL.test("你先退出一下全屏")); assert.ok(!asksQuit("你先退出一下全屏")); assert.ok(asksQuit("退出全屏，再退出微信"));
  assert.ok(aboutPage("把字放大")); assert.ok(aboutPage("网页放大到 150%")); assert.ok(!aboutPage("放大一点，现在太小了"));
  assert.ok(isZoomKey("cmd++", "darwin")); assert.ok(isZoomKey("ctrl+=", "win32")); assert.ok(!isZoomKey("cmd+-", "darwin"));
});
