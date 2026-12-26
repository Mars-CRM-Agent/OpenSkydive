// Windows of an app: brought up until it is really there, full screen read before it is changed (src/apps/show.js,
// full.js, undo.js, words.js). Every app and window is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { showApp } from "../src/apps/show.js";
import { fillScreen, fullState, winMaximize } from "../src/apps/full.js";
import { macLeaveFull } from "../src/apps/show-mac.js";
import { isZoomKey, leaveFull, maximizes, undoChanges } from "../src/apps/undo.js";
import { LEAVE_FULL, aboutPage, asksQuit, fullRequest, isDismissal, wantsBigger, windowRequest } from "../src/apps/words.js";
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

test("a window is made full screen once, read back, and never toggled out of it", async () => {
  const [orca] = APPS(), run = async (states, more = {}) => {
    const c = clock(), did = [];
    let set = 0;
    const r = await fillScreen(orca, { os: "darwin", full: async () => states(set, c.now()), enter: async () => { set++; did.push("set"); return { set: 0 }; }, press: async (_id, k) => { set++; did.push(k); }, ...c, ...more });
    return [JSON.parse(JSON.stringify(r)), did];
  };
  assert.deepEqual(await run(() => ({ full: true, fills: true })), [{ ok: true, key: "ctrl+cmd+f", already: true }, []]);
  assert.deepEqual(await run((n, t) => ({ full: n > 0 && t > 900 })), [{ ok: true, key: "ctrl+cmd+f", set: 0 }, ["set"]]);
  assert.deepEqual(await run((n) => ({ full: n > 1 })), [{ ok: true, key: "ctrl+cmd+f", set: 0 }, ["set", "ctrl+cmd+f"]]);
  assert.equal((await run(() => ({ full: false })))[0].ok, false);
  assert.deepEqual(await run((n) => ({ full: false, fills: n > 0 }), { os: "win32" }), [{ ok: true, key: "win+up" }, ["set"]], "the window is asked: no helper key has the Windows key");
  assert.deepEqual(await run((n) => ({ full: n > 0, fills: n > 0 }), { os: "win32", browser: true }), [{ ok: true, key: "f11" }, ["f11"]]);
});

test("only a request for one app's full screen is done without a planner, and 退下 names no app", () => {
  for (const [said, name] of [["把左卡全屏。", "左卡"], ["打开浏览器全屏", "浏览器"], ["不对，是浏览器全屏，你现在先退出一下，全屏。", "浏览器"], ["make Orca full screen please", "Orca"]]) assert.equal(fullRequest(said, "darwin")?.name, name, said);
  for (const said of ["全屏", "打开全屏", "退出全屏", "浏览器退出全屏", "把视频全屏播放", "把微信全屏，然后给我讲讲", "把微信放大"]) assert.equal(fullRequest(said, "darwin"), null, said);
  for (const said of ["退下", "退下吧。", "你可以退下了", "go away"]) assert.ok(isDismissal(said), said);
  for (const said of ["退下微信", "退出", "退出微信", "把它放下去"]) assert.ok(!isDismissal(said), said);
});

test("leaving full screen on the Mac is read back", async () => {
  const run = (after) => { let n = 0, set = false; return macLeaveFull("com.example.orca", { sleep: async () => { n++; }, ask: async (mode) => { if (mode === "unfull") set = true; return { full: !(set && n >= after) }; } }); };
  assert.equal(await run(5), true); assert.equal(await run(99), false);
  assert.equal(await macLeaveFull("com.example.orca", { ask: async () => ({ full: false }) }), false, "it was not full screen");
});

test("the Mac script never sets a window with the booleans JXA cannot pass", async () => {
  const src = await readFile(new URL("../src/apps/show-mac.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /, \$\.kCFBoolean/);
});

test("Windows: a window is maximized and put back by asking it, and only what is so counts", async () => {
  const [orca] = APPS(), asked = [], windows = [{ id: 7, min: true }, { id: 8, min: false, cloaked: false }];
  const deps = (done, w = windows) => ({ list: async () => ({ apps: [{ id: orca.id, windows: w }] }), ask: async (l) => { asked.push(l); return { done }; } });
  assert.equal(await winMaximize(orca, true, deps(true)), true); assert.equal(await winMaximize(orca, false, deps(false)), false);
  assert.deepEqual(asked, ["max 8", "unmax 8"]);
  assert.equal(await winMaximize(orca, true, deps(true, [windows[0]])), false, "no window up");
  assert.deepEqual(["win+up", "Win + Down", "windows+up", "ctrl+up", "f11", undefined].map(maximizes), [true, false, true, null, null, null]);
  const back = async (done) => undoChanges([{ kind: "full", key: "win+up", app: orca }], { os: "win32", pressKey: async () => assert.fail("no key"), maximize: async (a, on) => a === orca && on === false && done });
  assert.equal((await back(true)).length, 1); assert.deepEqual(await back(false), [], "said only when it is back");
});

test("an app full on another Space is gone to before it leaves full screen, and is never called out of it unseen", async () => {
  const [orca] = APPS(), change = [{ kind: "full", key: "ctrl+cmd+f", app: orca }];
  const mac = ({ seen = false, shows = true, full = true, slow = 0 }) => {
    const did = [], c = clock(); let from = seen ? 0 : Infinity;
    const s = () => { const on = c.now() >= from; return { running: true, windows: on ? 1 : 0, full: on && full }; };
    return { did, deps: { os: "darwin", ...c, state: async () => s(), showApp: async () => { did.push("show"); if (shows) from = c.now() + slow; return { ok: shows }; }, leave: async () => { if (!s().full) return false; did.push("leave"); full = false; return true; } } };
  };
  const away = mac({}); assert.match((await undoChanges(change, away.deps))[0], /is out of full screen/); assert.deepEqual(away.did, ["show", "leave"]);
  const slow = mac({ slow: 1500 }); assert.match((await undoChanges(change, slow.deps))[0], /is out of full screen/, "its window is listed only after the switch"); assert.deepEqual(slow.did, ["show", "leave"]);
  assert.deepEqual(await undoChanges(change, mac({ slow: 60_000 }).deps), [], "never listed: nothing is claimed");
  const here = mac({ seen: true }); await undoChanges(change, here.deps); assert.deepEqual(here.did, ["leave"], "no switch when its window is here");
  assert.deepEqual(await undoChanges(change, mac({ shows: false }).deps), [], "not reached: nothing is claimed");
  const plain = mac({ seen: true, full: false }); assert.match((await undoChanges(change, plain.deps))[0], /is not in full screen/); assert.deepEqual(plain.did, []);
});
