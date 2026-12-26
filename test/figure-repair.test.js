// Figures that came with one part wrong and are put right, or go back, by the program (macOS and Windows, 2026-12-27).
import { test } from "node:test";
import assert from "node:assert/strict";
import { stretchFromWorking } from "../src/point/asked-place.js";
import { choiceAnswers } from "../src/point/choice-answer.js";
import { dataItem, foldSpans } from "../src/point/data-items.js";
import { drawnByHand, figureMissing, graphFromHand } from "../src/point/hand-drawn.js";
import { mathText } from "../src/point/mathtext.js";
import { setLine } from "../src/point/set-line.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { placesForTimes } from "../src/point/time-places.js";

const text = (t, x, y) => ({ type: "text", text: t, x, y, size: 14 }), said = "讲一下这道题，写出思路，再画出 v-t 图像";
const working = text("解题思路：\n1. 反应距离 = 20 × 0.5 = 10 m\n2. 刹车距离 = 40 m\n3. 总距离 = 50 m", 600, 400);

test("a graph drawn by hand whose line ends a little off its axes is read back, strokes given as from and to as well", () => {
  const { items, problems } = tidyItems({ items: [{ type: "polyline", from: [400, 500], to: [500, 500] }, { type: "polyline", from: [500, 500], to: [700, 700] }, { type: "arrow", from: [380, 720], to: [750, 720] }, { type: "arrow", from: [380, 720], to: [380, 480] }, text("t (s)", 755, 730), text("v (m/s)", 350, 460), text("20", 355, 505), text("0.5", 500, 735), text("4.5", 700, 735)] }, { said });
  assert.deepEqual(problems, []);
  assert.deepEqual(graphFromHand(items, null).find((it) => it.type === "graph")?.lines[0].points, [[0, 20], [0.5, 20], [4.5, 0]]);
});

test("a graph by hand without one number goes back the second time as well", () => {
  const items = [{ type: "polyline", points: [[430, 750], [430, 550]] }, { type: "polyline", points: [[430, 750], [800, 750]] }, { type: "polyline", points: [[430, 580], [474, 580], [831, 750]] }, text("v(m/s)", 415, 535), text("t(s)", 810, 740)];
  assert.match(drawnByHand(items, { said }), /graph is one item/);
  assert.match(drawnByHand(items, { said, back: true, drawn: true }), /graph is one item/);
  assert.equal(drawnByHand([...items, text("20", 400, 580), text("4.5", 790, 765)], { said, back: true, drawn: true }), "");
});

test("two axes and a line of numbers that are neither values nor places are no graph", () => {
  const axis = (dir, ...at) => dataItem({ type: "track", dir, unit: "", stops: at.map((v) => ({ at: v, label: String(v) })) }).item;
  const axes = [axis("right", 0, 0.5, 4.5), axis("up", 0, 20), working];
  assert.match(figureMissing([...axes, { type: "line", from: [20, 10, 0.5], to: [0, 20, 4.5] }], said), /only the axes/);
  assert.equal(figureMissing([...axes, { type: "line", from: [420, 610], to: [500, 700] }], said), "");
});

test("a graph inside an item called text is the graph", () => {
  assert.equal(dataItem({ type: "text", graph: { xname: "t", yname: "v", points: [[0, 20], [4.5, 0]] } })?.item.type, "graph");
  assert.equal(dataItem({ type: "text", text: "解", graph: { points: [[0, 20], [4.5, 0]] } }), null);
});

test("a fall given in minus metres starts at the top; its axis named y/m has metres", () => {
  const t = dataItem({ type: "track", dir: "down", name: "h (m)", stops: [{ at: 0, label: "0s" }, { at: -20, label: "2s" }, { at: -45, label: "3s" }], spans: [{ from: -20, to: -45 }] }).item;
  assert.deepEqual(t.stops.map((s) => [s.at, s.label]), [[0, "0s"], [20, "2s"], [45, "3s"]]);
  assert.deepEqual([t.spans[0].from, t.spans[0].to], [20, 45]);
  assert.equal(dataItem({ type: "track", dir: "down", name: "y/m", stops: [0, 20, 45] }).item.unit, "m");
});

test("a stretch between two times is the one between their places", () => {
  const t = dataItem({ type: "track", dir: "down", name: "下落 (m)", stops: [{ at: 0, label: "h=0m (t=0s)" }, { at: 20, label: "h=20m (t=2s)" }, { at: 45, label: "h=45m (t=3s)" }], spans: [{ from: 2, to: 3, label: "第3秒内" }] }).item;
  assert.deepEqual(t.stops.map((s) => s.at), [0, 20, 45]);
  assert.deepEqual([t.spans[0].from, t.spans[0].to], [20, 45]);
});

test("places called time/metres get both, and a stretch without a name its length", () => {
  const [t] = placesForTimes(foldSpans([{ type: "track", dir: "down", name: "t (s)", unit: "m", stops: [[0, "0/0m"], [2, "2/20m"], [3, "3/45m"]].map(([at, label]) => ({ at, label })) }, { type: "track", spans: [{ from: 2, to: 3 }], label: "第3秒内: 25m" }]));
  assert.deepEqual(t.stops.map((s) => [s.at, s.label]), [[0, "t = 0 s"], [20, "t = 2 s"], [45, "t = 3 s"]]);
  assert.deepEqual([t.spans[0].from, t.spans[0].to, t.spans[0].label], [20, 45, "第3秒内: 25m"]);
  const made = dataItem({ type: "track", dir: "down", unit: "m", stops: [0, 20, 45], spans: [{ from: 20, to: 45 }] }).item;
  assert.equal(stretchFromWorking([made])[0].spans[0].label, "25 m");
});

test("the choice the working ends with counts, in the last of two texts", () => {
  const row = (t, x, y) => ({ tokens: [[t, x, y, t.length * 14, 26]] }), page = [row("A. 5 m", 60, 500), row("B. 15 m", 360, 500), row("C. 25 m", 60, 560), row("D. 40 m", 360, 560)], id = (v) => v, sp = { fromX: id, fromY: id, toX: id, toY: id };
  const steps = text("1. 用位移公式\n2. 代入\nh₂ = 60 − 20 = 40 m", 600, 400), end = text("第2秒内的位移：\nΔx = 40 − 25 = 15 m\n小球上升的距离为 15 m。", 600, 500);
  assert.equal(choiceAnswers([{ type: "circle", text: "C", x: 60, y: 573 }, end], page, sp)[0].text, "B.");
  assert.equal(choiceAnswers([steps, end], page, sp).at(-1).text, "B");
});

test("a formula breaks before a plus or a minus outside brackets, not inside them", () => {
  assert.deepEqual(setLine("S₃ = 1/2 × 10 × 3² - 1/2 × 10 × 2²", 1, 13).lines, ["S₃ = 1/2 × 10 × 3²", "- 1/2 × 10 × 2²"]);
  assert.deepEqual(setLine("(2) 20 × 0.5 + (20² − 0)/(2 × 5) = 50 m", 1, 16).lines, ["(2) 20 × 0.5", "+ (20² − 0)/(2 × 5) = 50 m"]);
  assert.equal(mathText("$v_0 = 20\\mbox{ m/s}$").replace(/\s+/g, " ").trim(), "v₀ = 20 m/s");
});
