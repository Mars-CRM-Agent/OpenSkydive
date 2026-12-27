// Figures whose values the planner gave right and whose form it did not (four live answers, macOS, 2026-12-27).
import { foreignWorking } from "../src/point/figure-truth.js";
import { dataItem, graphFromAxes } from "../src/point/data-items.js";
import { starOf } from "../src/point/star.js";
import test from "node:test";
import assert from "node:assert/strict";
import { graphMissing, placeMissing, stretchFromWorking } from "../src/point/asked-place.js";
import { clipTo, flatItems } from "../src/point/board-axes.js";
import { figureFault, gravityFault } from "../src/point/figure-truth.js";
import { drawnByHand, forceArrows } from "../src/point/hand-drawn.js";
import { mathText } from "../src/point/mathtext.js";
import { markScreen } from "../src/point/mark.js";
import { resultMissing } from "../src/point/hand-drawn.js";
import { markGap } from "../src/point/mark-run.js";
import { markState } from "../src/point/mark-state.js";
import { strayItems } from "../src/point/stray-items.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { foldAxes, foldWays } from "../src/point/fold-axes.js";

const track = (stops, more = {}) => ({ type: "track", dir: "right", stops: stops.map(([at, label = ""]) => ({ at, label })), spans: [], ...more });

test("a line in values beside its axis of times, the other axis only a name, is a graph", () => {
  const line = { type: "polyline", label: "v-t 图", points: [[0, 20], [0.5, 20], [4.5, 0]] }, work = { type: "text", text: "解：\n1\n2" };
  const times = track([[0, "0"], [0.5, "0.5"], [4.5, "4.5"]], { name: "t/s" });
  const out = foldAxes([times, { text: "v/(m/s)" }, line, { text: "20" }, work]);
  assert.equal(out.length, 2, "the axis, its name and its number are in the graph");
  assert.deepEqual([out[0].type, out[0].xname, out[0].xunit, out[0].yname, out[0].yunit], ["graph", "t", "s", "v", "m/s"]);
  assert.deepEqual(out[0].points, line.points);
  const far = { ...line, points: [[100, 200], [300, 200], [500, 400]] };
  assert.equal(foldAxes([times, { text: "v/(m/s)" }, far, work]).length, 4, "places in the picture stay");
  assert.equal(foldAxes([times, line, work]).length, 3, "without the other axis nothing is guessed");
});

test("arrows placed by the values of the track beside them are its stretches", () => {
  const t = track([[0, "甲地"], [180, "相遇点"], [300, "乙地"]]), arrow = (a, b, label) => ({ type: "arrow", from: [a, 450], to: [b, 450], label });
  const out = foldWays([t, arrow(0, 180, "客车"), arrow(300, 180, "货车"), { type: "circle", x: 180, y: 450, text: "x" }]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].spans, [{ from: 0, to: 180, label: "客车" }, { from: 180, to: 300, label: "货车" }]);
  const own = [t, arrow(410, 600, "客车"), arrow(800, 600, "货车")];
  assert.deepEqual(foldWays(own), own, "places in the picture stay");
});

test("a line past the ranges of its axes is cut at them", () => {
  const box = { xmin: -2, xmax: 4, ymin: -5, ymax: 1 };
  assert.deepEqual(clipTo([[-1.5, -7], [3.5, 3]], box).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)), [[-0.5, -5], [2.5, 1]]);
  assert.deepEqual(clipTo([[0, 0], [1, 1]], box), [[0, 0], [1, 1]]);
  assert.deepEqual(clipTo([[5, 0], [6, 1]], box), []);
  assert.deepEqual(flatItems([{ type: "point", on: "axes", points: [[0, -4], [2, 0]] }]), [{ type: "point", on: "axes", x: 0, y: -4 }, { type: "point", on: "axes", x: 2, y: 0 }]);
});

test("a throw without the places its working finds goes back", () => {
  const work = { type: "text", text: "h₁ = 25 m\nh₂ = 40 m\nΔh = 40 - 25 = 15 m" }, rise = (...at) => track(at.map((v) => [v]), { dir: "up" });
  assert.match(placeMissing([rise(0, 30), work], []), /no stop at 25 and 40/);
  assert.equal(placeMissing([rise(0, 25, 40), work], []), "");
  assert.equal(placeMissing([rise(0, 30), { type: "text", text: "x" }], []), "");
});

test("a level row of numbers named t is the axis of a graph", () => {
  const page = [{ tokens: [["画出 v-t 图像", 0, 0, 100, 20]] }];
  assert.match(graphMissing([track([[0, "0"], [4.5, "4.5"]], { name: "t/s" })], page), /only its axis of time/);
  assert.equal(graphMissing([track([[0, "0"], [4.5, "4.5"]], { name: "s/km" })], page), "");
  assert.match(graphMissing([track([[0, "0s (20m/s)"], [0.5, "0.5s (20m/s)"], [4.5, "4.5s (0m/s)"]], { unit: "s" })], page), /only its axis of time/, "the time and the speed then");
  assert.equal(graphMissing([track([[0, "0s (0m)"], [20, "2s (20m)"], [45, "3s (45m)"]], { unit: "m" })], page), "", "places with their times");
});

test("weight up and support down change names; one alone stays", () => {
  const arrow = (label, dy) => ({ type: "arrow", from: [600, 500], to: [600, 500 + dy], label }), names = (list) => forceArrows(list, "画出受力示意图").map((a) => a.label);
  assert.deepEqual(names([arrow("G=20 N", -80), arrow("F_N=20 N", 80)]), ["F_N=20 N", "G=20 N"]);
  assert.deepEqual(names([arrow("G=20 N", 80), arrow("F_N=20 N", -80)]), ["G=20 N", "F_N=20 N"]);
  assert.deepEqual(names([arrow("G=20 N", 80), arrow("N", 80)]), ["G=20 N", "N"], "pressure on the floor may point down");
});

test("one time at two places goes back", () => {
  const rise = (a, b) => [track([[0, "地面"], [25, a], [40, b]], { dir: "up" })];
  assert.match(figureFault(rise("t=1s", "t=1s")), /time 1 s at 25 and at 40/);
  assert.match(figureFault(rise("25 (t=1s)", "40 (t=1s)")), /time 1 s at 25 and at 40/);
  assert.equal(figureFault(rise("t=1s, v=20 m/s", "t=2s, v=10 m/s")), "");
});

test("the last length worked out for the nth second is marked where one pair is that far apart", () => {
  const t = track([[0, "0"], [25, "25"], [40, "40"]], { dir: "up" }), spans = (text) => stretchFromWorking([t, { type: "text", text }])[0].spans;
  assert.deepEqual(spans("第2秒内即 t=1s 到 t=2s\\nh = (20 + 10)/2 = 15 m\\n答案：B"), [{ from: 25, to: 40, label: "15 m" }]);
  assert.deepEqual(spans("h = (20 + 10)/2 = 15 m"), [], "no second is asked for");
  assert.deepEqual(spans("第2秒内\\nh = 25 m"), [], "a place is no way between two");
});

test("working in the label of a text is written, the page's address is not", () => {
  const text = (it) => tidyItems({ items: [it] }).items[0].text;
  assert.equal(text({ type: "text", text: "127.0.0.1:80/a.html?1", label: "解：\\n3 h" }), "解：\\n3 h");
  assert.equal(text({ type: "text", text: "解：", label: "1\\n2" }), "解：\n1\\n2");
  assert.equal(text({ type: "text", text: "example.com" }), "example.com");
});

test("an empty call where a page is to be solved draws no ring and says so", async () => {
  const events = [], call = (said) => markScreen({ args: {}, context: { pointer: { x: 10, y: 10 } }, emit: (e) => events.push(e), state: { said } });
  assert.match(await call("讲一下这道一次函数题，写出解题思路，并画出图像。"), /^error: nothing was drawn: the call was empty/);
  assert.equal(events.length, 0);
  assert.match(await call("圈出我鼠标这里"), /^ok/);
  assert.equal(events.length, 1);
});

test("values worked out with 9.8 go back where the page says 10", () => {
  const page = (t) => [{ tokens: [[t, 0, 0, 100, 20]] }], force = [{ type: "arrow", label: "G = 19.6 N" }];
  assert.match(gravityFault(force, page("g 取 10 m/s²。")), /have 19\.6/);
  assert.equal(gravityFault([{ type: "arrow", label: "G = 20 N" }], page("g 取 10 m/s²。")), "");
  assert.equal(gravityFault(force, page("g 取 9.8 m/s²。")), "");
  assert.equal(gravityFault(force, page("质量为 2 kg")), "");
});

test("a point given by two equal ends, a division spelled out, a stretch beside a graph", () => {
  const [p] = tidyItems({ items: [{ type: "point", from: [6, 7], to: [6, 7], label: "t=1s" }] }).items;
  assert.deepEqual([p.type, p.x, p.y], ["point", 6, 7]);
  assert.equal(mathText("300 \\ Divine 100 = 3"), "300 ÷ 100 = 3");
  const fall = track([[5], [20], [45]], { dir: "down", unit: "m" }), graph = { type: "graph", lines: [{ points: [[0, 0], [3, 45]] }] };
  assert.deepEqual(stretchFromWorking([fall, graph, { type: "text", text: "45m - 20m = 25m" }])[0].spans, [{ from: 20, to: 45, label: "25 m" }]);
});

test("dots under each other named by their times go back twice: their places are no values", () => {
  const dot = (y, label) => ({ type: "point", x: 607, y, label }), items = [dot(300, "t=3s, v=0"), dot(450, "t=2s, v=10m/s"), dot(600, "t=1s, v=20m/s"), { type: "line", from: [607, 300], to: [607, 450] }];
  for (const back of [false, true]) assert.match(drawnByHand(items, { back }), /places along a path are one item of their values/);
  assert.equal(drawnByHand(items.slice(0, 2), { back: true }), "");
});

test("a line in places of the picture over its axis of times is the graph of its values", () => {
  const items = [{ name: "t (s)", type: "track", stops: [{ at: 0.5, label: "0.5" }, { at: 4.5, label: "4.5" }] }, { type: "polyline", points: [[405, 370], [459, 370], [895, 570]] }, { x: 405, y: 350, text: "v(m/s)" }, { x: 385, y: 370, text: "20" }, { type: "text", text: "a\nb\nc" }];
  const out = foldAxes(items);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].points, [[0, 20], [0.5, 20], [4.5, 0]]);
  assert.deepEqual([out[0].type, out[0].xname, out[0].xunit, out[0].yname, out[0].yunit], ["graph", "t", "s", "v", "m/s"]);
  assert.equal(foldAxes(items.filter((it) => it.text !== "20")).some((it) => it.type === "graph"), false);
  assert.equal(foldAxes(items.with(1, { type: "polyline", points: [[405, 370], [700, 370], [895, 570]] })).some((it) => it.type === "graph"), false);
});

test("arrows given by one spot each go back, and a pointer to the figure is no answer", () => {
  const spots = [[625, 487], [625, 667], [715, 577]].map(([x, y]) => tidyItems({ items: [{ type: "arrow", x, y }] }).items[0]);
  assert.match(drawnByHand(spots), /an arrow needs both its ends/);
  assert.equal(drawnByHand(spots.slice(0, 1)), "");
  const work = { type: "text", text: "a\nb\nc" };
  assert.deepEqual(strayItems([{ type: "text", text: "(见右侧示意图)", x: 8, y: 9 }, work], null), [work]);
});

test("a figure still missing after two refusals does not count as done", () => {
  const run = { said: ["讲一下这道题，写出解题思路，并画出图像。"], saidMessages: () => [{ role: "user", content: "讲一下这道题，写出解题思路，并画出图像。" }] };
  Object.assign(markState(run), { board: true, drawn: 1, strokes: 3, texts: 2, last: { drawn: true, texts: 2, left: ["the figure asked for is missing or has no values: say in your reply that it is not finished"] } });
  assert.match(String(markGap(run, "已画出图像")), /figure asked for is missing/);
});

test("an answer sent back once and still without its value does not count as done", () => {
  const run = { said: ["讲一下这道题，写出解题思路，并画出图像。"], saidMessages: () => [{ role: "user", content: "讲一下这道题，写出解题思路，并画出图像。" }] };
  Object.assign(markState(run), { board: true, drawn: 1, strokes: 3, texts: 2, last: { drawn: true, texts: 2, left: ["still not right: the page asks for a value and your working never works it out"] } });
  assert.match(String(markGap(run, "已画出图像")), /never works it out/);
});

test("a sum with the bars of absolute values works its value out", () => {
  const page = [{ tokens: [["已知一次函数 y = 2x - 4。(2) 求图像与两条坐标轴围成的三角形面积。", 0, 0, 100, 20]] }], said = "讲一下这道题，写出解题思路，并画出图像。";
  assert.equal(resultMissing([{ type: "text", text: "1. 图像是直线。\n2. x=0, y=-4; y=0, x=2。\n3. 面积：\n|2| * |-4| / 2 = 4。" }], page, said), "");
  assert.match(resultMissing([{ type: "text", text: "1. 图像是直线。\n2. x=0, y=-4。\n3. 算出面积。" }], page, said), /never works it out/);
});

test("a graph over time whose stretches are not the times worked out goes back", () => {
  const graph = (end) => ({ type: "graph", xAxis: { text: "t (s)" }, lines: [{ points: [[0, 20], [0.5, 20], [end, 0]] }] });
  const work = (line) => ({ type: "text", text: "(2) 反应距离：20 m/s * 0.5 s = 10 m\n" + line + "\n总距离 = 10 m + 40 m = 50 m。" });
  assert.match(figureFault([graph(3.5), work("刹车时间：(v - v0)/a = (0 - 20)/(-5) = 4 s")]), /stretch of 4 s/);
  assert.equal(figureFault([graph(4.5), work("刹车时间：(v - v0)/a = (0 - 20)/(-5) = 4 s")]), "");
  assert.equal(figureFault([graph(4.5), work("总时间 = 0.5 + 4 = 4.5 s。")]), "");
  assert.equal(figureFault([graph(3.5), work("反应时间 0.5 s")]), "");
});

test("a force that carries the body's name goes back", () => {
  const star = (up) => [{ type: "star", arrows: [{ v: [0, -100], label: up }, { v: [0, 100], label: "G = 20 N" }, { v: [100, 0], label: "F = 10 N" }] }];
  assert.match(figureFault(star("木箱")), /has the body's name/);
  for (const up of ["N", "支持力", "N = 20 N", "摩擦力"]) assert.equal(figureFault(star(up)), "");
  assert.equal(figureFault([{ type: "star", arrows: [{ v: [0, -1], label: "北" }, { v: [0, 1], label: "南" }, { v: [1, 0], label: "东" }] }]), "");
});

test("a force given as a dashed arrow stays in the diagram", () => {
  const at = (to, more) => ({ type: "arrow", from: [600, 580], to, ...more }), say = (text, x, y) => ({ type: "text", text, x, y });
  const items = [at([600, 390], { dashed: true }), at([600, 770]), at([790, 580]), at([410, 580]), say("N = 20N", 617, 397), say("G = 20N", 617, 747), say("F = 10N", 747, 557), say("f = 4N", 427, 557), say("解题思路：\n1. 受力分析。\n2. 列方程。", 440, 330)];
  assert.deepEqual(starOf(items).find((it) => it.type === "star").arrows.map((a) => a.label).sort(), ["F = 10N", "G = 20N", "N = 20N", "f = 4N"]);
  const twice = starOf([at([790, 560], { dashed: true }), ...items.slice(1)]).find((it) => it.type === "star");
  assert.equal(twice.arrows.length, 3);
});
test("axes without one number beside working become a graph with its values", () => {
  const work = { type: "text", x: 640, y: 340, text: "1. 取两点。\n2. 画直线。\n3. 面积为 4。" }, line = { type: "polyline", on: "axes", points: [[-1, -6], [3, 2]] }, axes = { type: "axes", xmin: -2, xmax: 4, ymin: -5, ymax: 2 };
  assert.ok(graphFromAxes([line, work, axes]).some((it) => it.type === "graph"));
  assert.ok(!graphFromAxes([axes, line, { type: "text", on: "axes", text: "y = 2x - 4", x: 1, y: 1 }, work]).some((it) => it.type === "graph"));
});
test("working in English on a page in Chinese goes back", () => {
  const page = [{ tokens: [["从地面以初速度竖直向上抛出一个小球，不计空气阻力。", 0, 0, 100, 20]] }], said = "写出解题思路，并画出示意图", en = { type: "text", text: "1st s: v=30->20m/s\nDistance in 2nd s = 40m - 25m = 15m." };
  assert.match(foreignWorking([en], page, said), /in Chinese/);
  assert.equal(foreignWorking([en], page, "用英文写出解题思路"), "");
  assert.equal(foreignWorking([{ type: "text", text: "v = v0 + at = 30 - 10 × 2 = 10 m/s, h = 40 m" }], page, said), "");
  assert.equal(foreignWorking([en, { type: "text", text: "解题思路" }], page, said), "");
});
test("the equation given beside a graph's only line stands by the line", () => {
  const points = [[-2, 4], [-1, 1], [0, 0], [1, 1], [2, 4]], label = (more) => dataItem({ type: "graph", lines: [{ points }], ...more }, 0).item.lines.map((l) => l.label);
  assert.deepEqual(label({ label: "y = x^2" }), ["y = x^2"]);
  assert.deepEqual(label({ title: "y = x^2" }), ["y = x^2"]);
  assert.deepEqual(label({ label: "y = x^2", lines: [{ points, label: "y = x²" }] }), ["y = x²"]);
  assert.deepEqual(label({ label: "v-t 图" }), [""]);
  assert.deepEqual(label({ label: "y = x^2", lines: [{ points }, { points: points.map(([x, y]) => [x, -y]) }] }), ["", ""]);
});
