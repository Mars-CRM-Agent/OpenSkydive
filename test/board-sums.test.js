// Sums that do not hold go back once, and figures given in a new form (macOS, 2026-12-27). The questions are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dataItem, foldSpans } from "../src/point/data-items.js";
import { drawnByHand, figureMissing, pictureValues, resultMissing } from "../src/point/hand-drawn.js";
import { mathText } from "../src/point/mathtext.js";
import { wrongSum, wrongSums } from "../src/point/sums.js";
import { tidyItems } from "../src/point/tidy-items.js";

test("a sum that does not hold is found, on one row or over two", () => {
  for (const t of ["1. 3+4 = 8", "s = 20 × 4 = 40 m", "x = (30² - 0²)\n/ (2×5) = 450/10 = 45 m", "5 − 2 × 3 = 9"]) assert.ok(wrongSum(t), t);
  assert.match(wrongSums([{ type: "text", text: "s = 20 × 4 = 40 m" }]), /"20 × 4 = 40".*left side is 80, the right side 40/);
  assert.equal(wrongSums([{ type: "circle", text: "3+4 = 8" }]), "");
});

test("sums that hold, names, units and quotients are left alone", () => {
  for (const t of ["5 km = 5000 m", "15 min = 0.25 h", "3:4 = 6:8", "1,000 = 10×100", "17÷5=3……2", "v = 5000m / 1500s ≈ 3.33 m/s", "10/3 = 3.3", "h₃ − h₂ = 45 − 20 = 25 m", "h(1) = 30(1) − 1/2(10)(1²) = 25 m",
    "½ × 10 × 3² = 45 m", "x = ½ × \n20 × 4 = 40 m", "300÷(60+40)=3小时", "2/3 ≈ 0.67", "|1 − (−3)| = 4", "(−3+5)/2 = 1", "2^3 = 8", "50% = 0.5", "3 1/2 = 3.5", "2 h 30 min = 150 min", "x₁ = 5\n- 20 = 25"]) assert.equal(wrongSum(t), null, t);
});

test("a line of small values where a graph was asked for is that graph", () => {
  const items = [{ type: "polyline", points: [[0, -4], [2, 0]], text: "y=2x-4" }, { type: "text", text: "x=0, y=-4\\ny=0, x=2" }], [g] = tidyItems({ items }, { said: "写出思路，并画出图像。" }).items;
  assert.equal(g.type, "graph");
  assert.deepEqual([g.lines[0].points, g.lines[0].label], [[[0, -4], [2, 0]], "y=2x-4"]);
  assert.equal(tidyItems({ items }, { said: "underline the title" }).items[0].type, "line");
  assert.equal(tidyItems({ items: [{ type: "line", from: [400, 500], to: [700, 500] }] }, { said: "画出图像" }).items[0].type, "line");
});

test("arrows along a line are places on a way", () => {
  const way = [{ type: "line", from: [404, 496], to: [815, 496] }, { type: "arrow", from: [404, 496], to: [650, 496], label: "P" }, { type: "arrow", from: [815, 496], to: [650, 496], label: "Q" }, { type: "circle", x: 650, y: 496, r: 4 }];
  assert.match(drawnByHand(way), /one item of their values/);
  assert.equal(drawnByHand(way.slice(0, 2)), "");
});

test("web page signs of fractions, and the letter O for a nought", () => {
  assert.equal(mathText("x = &frac{1}{2}at&sup2; = &frac12;&times;8"), "x = 1/2at² = ½×8");
  assert.equal(mathText("10\\\\u2013times;5"), "10×5");
  assert.equal(dataItem({ type: "track", dir: "down", stops: [{ at: 0, label: "t=0s, O m" }, { at: 20, label: "t=2s, 20m" }] }).item.stops[0].label, "t=0s, 0 m");
});

test("working that never gets to the value goes back, one that does stays", () => {
  const page = (...l) => l.map((text, i) => ({ text, tokens: [[text, 100, 200 + i * 40, 200, 20]] })), said = "写出解题思路，并画出线段图。", q = page("2. 两车相距 200 km，每小时各行 50 km。", "求几小时后相遇。");
  const plan = [{ type: "text", text: "思路：\\n1. 先求速度和。\\n2. 再用总路程除以速度和。" }], done = [{ type: "text", text: "思路：\\n速度和 50+50=100\\n时间 = 200/100 = 2 小时" }];
  assert.match(resultMissing(plan, q, said), /never works it out/);
  assert.equal(resultMissing(done, q, said), "");
  assert.equal(resultMissing(plan, page("2. 按要求朗读课文。"), said), "");
  assert.equal(resultMissing(plan, q, "underline the title"), "");
  assert.match(figureMissing([...done, { type: "polyline", points: [[403, 490], [403, 500], [811, 500]] }], said), /asked for a figure/);
});

test("a second track with nothing to draw does not send the good one back", () => {
  const out = foldSpans([{ type: "track", stops: [{ at: 0, label: "A" }, { at: 180, label: "B" }] }, { type: "track", at: 0, label: "3 h" }]);
  assert.equal(out.length, 1);
});

test("a graph in places of the picture, and a fall at equal distances, go back once", () => {
  const work = { type: "text", text: "v = 20 m/s\\nt = 4 s\\n(-400)/(-10) = 40" }, g = (points) => dataItem({ type: "graph", xname: "t", yname: "v", points }).item;
  assert.match(pictureValues([g([[400, 750], [450, 750], [850, 500]]), work], []), /places in the picture/);
  for (const p of [[[0, 20], [4, 0]], [[1900, 100], [2000, 500]]]) assert.equal(pictureValues([g(p), { ...work, text: "In 1900 it was 100" }], []), "");
  const fall = { type: "track", dir: "down", stops: [0, 1, 2, 3].map((n) => ({ at: n * 10, label: `t=${n}s` })) };
  assert.match(dataItem(fall).problem, /its stops are times/);
  assert.ok(dataItem(fall, 0, { again: true }).item);
  assert.ok(dataItem({ ...fall, dir: "right", unit: "m" }).item);
});

test("a fraction and a change whose signs were lost, and an axis's name on the line", () => {
  assert.equal(mathText("h = &#x21;{1}{2}gt^2"), "h = 1/2gt²");
  assert.equal(mathText("&#x21;h = 45 m"), "Δh = 45 m");
  assert.equal(mathText("5! = 120, a != b"), "5! = 120, a ≠ b");
  assert.equal(dataItem({ type: "graph", xname: "t(s)", yname: "v(m/s)", lines: [{ points: [[0, 20], [4, 0]], label: "v (m/s)" }] }).item.lines[0].label, "");
});
