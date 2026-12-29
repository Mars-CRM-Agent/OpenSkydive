import { test } from "node:test";
import assert from "node:assert/strict";
import { drawTarget, fitFigure, screenDrawWords, screenDrawNote } from "../src/point/screen-draw.js";
import { toolsFor, wantsDraw } from "../src/agent/tools.js";
import { markScreen, wantsMark } from "../src/point/mark.js";

const user = (...texts) => texts.map((content) => ({ role: "user", content }));
const names = (tools) => new Set(tools.map((t) => t.function.name));

// The founder's own words on 2026-12-24 (0.1.50 sent all three to Notes), and other ways to say it.
const SCREEN = [
  "在我屏幕上画一个鹈鹕骑自行车。",
  "在我的屏幕上画一个鹈鹕骑自行车。",
  "来测试一下，你在屏幕上面给我画一个正方形。",
  "在屏幕上画一只猫",
  "在桌面上直接画一个太阳",
  "直接画在我的屏幕上，一棵树",
  "在我螢幕上畫一隻貓",
  "在螢幕上面幫我畫一個正方形",
  "draw a pelican riding a bicycle on my screen",
  "Please sketch a house on the screen",
];
const CANVAS = [
  "在备忘录里画一个正方形",
  "打开备忘录，在屏幕上画一只猫",
  "用画图在屏幕上画一个太阳",
  "画一只猫",
  "帮我画一个鹈鹕骑自行车",
  "draw a cat in Notes",
  "在備忘錄裡畫一個正方形",
];
const NEITHER = ["屏幕画面很卡", "打开计算器", "屏幕上的画质不好", "在屏幕上圈出这个按钮"];

test("a picture on the screen itself is told from one in an app", () => {
  for (const t of SCREEN) assert.equal(drawTarget([t]), "screen", t);
  for (const t of CANVAS) assert.equal(drawTarget([t]), "canvas", t);
  for (const t of NEITHER) assert.equal(screenDrawWords(t), false, t);
});

test("the newest picture request decides; context lines are not the user's words", () => {
  assert.equal(drawTarget(["在我屏幕上画一个鹈鹕", "在备忘录里画一个正方形"]), "canvas");
  assert.equal(drawTarget(["在备忘录里画一个正方形", "在我屏幕上画一个鹈鹕"]), "screen");
  assert.equal(drawTarget(["在我屏幕上画一个鹈鹕", "继续"]), "screen");
  assert.equal(drawTarget(["[Pointer: over Notes (com.apple.Notes), at screen (10, 20)]\n在我屏幕上画一只猫"]), "screen");
  assert.equal(drawTarget(["打开计算器"]), null);
});

test("a screen drawing gets mark_screen and never draw; an app drawing keeps draw", () => {
  for (const t of SCREEN) {
    const got = names(toolsFor(user(t), { canDraw: true }));
    assert.ok(got.has("mark_screen"), t);
    assert.ok(!got.has("draw"), t);
    assert.equal(wantsDraw(user(t)), false, t);
    assert.equal(wantsMark(user(t)), true, t);
  }
  for (const t of ["在备忘录里画一个正方形", "画一只猫"]) {
    const got = names(toolsFor(user(t), { canDraw: true }));
    assert.ok(got.has("draw"), t);
    assert.equal(wantsDraw(user(t)), true, t);
  }
  // A follow-up in a screen drawing thread ("继续") keeps mark_screen; naming an app mid-run switches to draw.
  assert.ok(names(toolsFor(user("继续"), { canDraw: true, screenDraw: true })).has("mark_screen"));
  assert.ok(!names(toolsFor(user("继续"), { canDraw: true, screenDraw: true, drawing: true })).has("draw"));
  assert.ok(names(toolsFor(user("继续", "还是在备忘录里画吧"), { canDraw: true, screenDraw: true })).has("draw"));
});

test("the screen note asks for one freehand mark_screen call and never names a canvas app", () => {
  const n = screenDrawNote();
  assert.match(n, /mark_screen/);
  assert.match(n, /freehand/);
  assert.match(n, /at most 40 strokes/);
  assert.doesNotMatch(n, /Notes|Paint|canvas first/);
});

test("fitFigure centres the figure on the display and scales it to the fill", () => {
  const square = [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]];
  const [s] = fitFigure(square, { x: 0, y: 0, width: 1000, height: 600 }, 0.5);
  assert.deepEqual(s[0], [350, 150]);
  assert.deepEqual(s[2], [650, 450]);
  const [d] = fitFigure([[[5, 5], [5, 5]]], { x: 100, y: 100, width: 200, height: 200 });
  assert.deepEqual(d, [[200, 200], [200, 200]]);
});

test("markScreen in a screen drawing run centres the figure and keeps it the longest time", async () => {
  const events = [];
  const out = await markScreen({
    args: { shape: "freehand", relative: true, strokes: [[[-300, 0], [300, 0]], [[0, -200], [0, 200]]], seconds: 5 },
    context: { screenDraw: true, pointer: { x: 1700, y: 900 } },
    emit: (e) => events.push(e), os: "darwin",
    display: async (at) => (at.x === 1700 ? { x: 1440, y: 0, width: 1920, height: 1080 } : null),
  });
  assert.match(out, /centred on the user's screen/);
  const ev = events[0];
  assert.equal(ev.seconds, 30);
  assert.deepEqual([ev.x, ev.y], [2400, 540]);
  const xs = ev.strokes.flat().map((p) => p[0]);
  assert.ok(Math.min(...xs) >= 1440 && Math.max(...xs) <= 3360);
});

test("markScreen outside a screen drawing run is unchanged", async () => {
  const events = [];
  await markScreen({ args: { shape: "freehand", relative: true, strokes: [[[0, 0], [10, 0]]] }, context: { pointer: { x: 50, y: 60 } }, emit: (e) => events.push(e), os: "darwin", display: async () => assert.fail("no display lookup") });
  assert.deepEqual(events[0].strokes, [[[50, 60], [60, 60]]]);
  assert.equal(events[0].seconds, 6);
});

test("a request about the page does not go on with an earlier picture, and a line under something opens no canvas", () => {
  const P = "在我屏幕上画一个鹈鹕", G = "在屏幕上画一个函数图像，y 等于 x 的平方。", N = "在备忘录里画一只猫";
  const QUIZ = "做一下屏幕上的这张小练习，把答案写在横线上。", LINE = "给第二行代码下面画一条线", NOTE = "在屏幕上把写着记得带水壶的那条消息标注出来";
  for (const before of [[], [P], [G], [N]]) for (const t of [QUIZ, LINE, NOTE]) {
    assert.equal(drawTarget([...before, t]), null, [...before, t].join(" | "));
    assert.equal(wantsDraw(user(...before, t)), false, [...before, t].join(" | "));
  }
  assert.equal(drawTarget([N, "继续"]), "canvas");
  assert.equal(drawTarget([NOTE, P]), "screen");
});
