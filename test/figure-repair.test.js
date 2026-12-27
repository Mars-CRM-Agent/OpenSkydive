// Figures that came with one part wrong and are put right, or go back, by the program (macOS and Windows, 2026-12-27).
import { test } from "node:test";
import assert from "node:assert/strict";
import { stretchFromWorking } from "../src/point/asked-place.js";
import { choiceAnswers } from "../src/point/choice-answer.js";
import { dataItem, foldSpans } from "../src/point/data-items.js";
import { drawnByHand, figureMissing, graphFromHand } from "../src/point/hand-drawn.js";
import { mathText } from "../src/point/mathtext.js";
import { keepWorking } from "../src/point/kept-working.js";
import { shown } from "../src/point/plot-kit.js";
import { setLine, whole } from "../src/point/set-line.js";
import { starOf } from "../src/point/star.js";
import { strayItems } from "../src/point/stray-items.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { placesForTimes } from "../src/point/time-places.js";

const text = (t, x, y) => ({ type: "text", text: t, x, y, size: 14 }), said = "讲一下这道题，写出思路，再画出 v-t 图像";
const working = text("解题思路：\n1. 反应距离 = 20 × 0.5 = 10 m\n2. 刹车距离 = 40 m\n3. 总距离 = 50 m", 600, 400);

test("a graph drawn by hand whose line ends a little off its axes is read back, strokes given as from and to as well", () => {
  const { items, problems } = tidyItems({ items: [{ type: "polyline", from: [400, 500], to: [500, 500] }, { type: "polyline", from: [500, 500], to: [700, 700] }, { type: "arrow", from: [380, 720], to: [750, 720] }, { type: "arrow", from: [380, 720], to: [380, 480] }, text("t (s)", 755, 730), text("v (m/s)", 350, 460), text("20", 355, 505), text("0.5", 500, 735), text("4.5", 700, 735)] }, { said });
  assert.deepEqual(problems, []);
  assert.deepEqual(graphFromHand(items, null).find((it) => it.type === "graph")?.lines[0].points, [[0, 20], [0.5, 20], [4.5, 0]]);
});

test("a low graph of plain lines, its line given whole and in pieces, is one line; axes drawn once more are none", () => {
  const line = (from, to) => ({ type: "line", from, to }), words = [text("t/s", 835, 470), text("v/m/s", 550, 415), text("20", 525, 420), text("0.5", 580, 475), text("4.5", 810, 475)];
  const low = graphFromHand([{ type: "polyline", points: [[550, 430], [580, 430], [810, 470]] }, line([550, 430], [580, 430]), line([580, 430], [810, 470]), line([550, 470], [830, 470]), line([550, 470], [550, 420]), ...words], null);
  const guided = graphFromHand([line([502, 700], [502, 760]), { type: "polyline", points: [[452, 700], [502, 700], [802, 760]] }, { type: "arrow", from: [452, 760], to: [802, 760] }, { type: "arrow", from: [452, 760], to: [452, 690] }, text("20", 432, 700), text("0.5", 492, 770), text("4.5", 792, 770)], null);
  assert.deepEqual(guided.find((it) => it.type === "graph")?.lines.map((l) => l.points), [[[0, 20], [0.5, 20], [4.5, 0]]], "the guide is not the axis");
  assert.deepEqual(low.map((it) => it.type), ["graph"]);
  assert.deepEqual(low[0].lines.map((l) => l.points), [[[0, 20], [0.5, 20], [4.5, 0]]]);
  const arrow = (from, to) => ({ type: "arrow", from, to });
  const twice = graphFromHand([{ type: "polyline", points: [[400, 450], [400, 750], [800, 750]] }, arrow([400, 750], [400, 430]), arrow([400, 750], [820, 750]), text("v (m/s)", 350, 440), text("t (s)", 810, 760), text("20", 370, 460), { type: "polyline", points: [[400, 470], [450, 470], [780, 750]] }, text("0.5", 440, 760), text("4.5", 770, 760)], null);
  assert.deepEqual(twice.find((it) => it.type === "graph").lines.map((l) => l.points), [[[0, 20], [0.5, 20], [4.5, 0]]]);
  assert.equal(twice.some((it) => it.type === "polyline"), false);
});

test("points one under another name the places of a track without names; stretches named by a time name their start", () => {
  const dot = (t, y) => ({ type: "point", text: t, x: 415, y }), out = placesForTimes([dot("t=0, h=0", 407), dot("t=1s", 433), dot("t=2s, h_2=20m", 512), dot("t=3s, h_3=45m", 643), { type: "track", track: { dir: "down" }, stops: [0, 5, 20, 45].map((at) => ({ at })), spans: [{ from: 20, to: 45 }] }]);
  assert.deepEqual(out.map((it) => it.type), ["track"]);
  assert.deepEqual(out[0].stops.map((s) => s.label), ["t=0, h=0", "t=1s", "t=2s, h_2=20m", "t=3s, h_3=45m"]);
  const t = dataItem({ type: "track", dir: "down", spans: [{ from: 0, to: 20, label: "t=0, v=0" }, { from: 20, to: 45, label: "t=2s, h=20m" }, { from: 45, to: 55, label: "t=3s, h=45m" }], stops: [{ at: 0 }, { at: 20 }, { at: 45 }] }).item;
  assert.deepEqual([t.stops.map((s) => [s.at, s.label]), t.spans], [[[0, "t=0, v=0"], [20, "t=2s, h=20m"], [45, "t=3s, h=45m"]], []]);
  assert.equal(dataItem({ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "0s" }, { at: 20, label: "t=2s (h=20m)fw" }] }).item.stops[1].label, "t=2s (h=20m)");
});

test("words placed by \"from\" name the forces; a length and a time in one label are two values", () => {
  const force = (text, x, y) => [{ type: "arrow", from: [600, 570], to: [x, y] }, { type: "text", text, from: [x, y] }];
  const { items } = tidyItems({ items: [...force("G", 600, 670), ...force("F_N", 600, 470), ...force("F", 700, 570), ...force("f", 500, 570), { type: "text", x: 400, y: 380, text: "解：\\nF - f = ma\\na = 3 m/s²" }] });
  const star = starOf(items).find((it) => it.type === "star");
  assert.deepEqual(star?.arrows.map((a) => a.label), ["G", "FN", "F", "f"]);
  assert.ok(!starOf(items).some((it) => it.type === "text" && /^(?:G|F_?N|F|f)$/.test(it.text)));
  const bare = items.filter((it) => it.type === "arrow");
  assert.match(drawnByHand(bare, { said: "画出受力示意图" }), /every force needs its name/);
  assert.equal(drawnByHand(items, { said: "画出受力示意图" }), "", "names at the tips will do");
  assert.equal(drawnByHand(bare, { said: "画三个箭头" }), "", "arrows of no forces need no name");
  const t = dataItem({ type: "track", dir: "up", name: "h m", stops: [{ at: 0, label: "0" }, { at: 25, label: "25 m 1s" }, { at: 40, label: "40 m 2s" }] }).item;
  assert.deepEqual([t.name, t.stops.map((q) => q.label)], ["h (m)", ["0", "25 m, 1s", "40 m, 2s"]]);
});

test("two arrows of speeds are no figure of a throw; the area's own name is not written again", () => {
  const work = { type: "text", text: "解：\nh1 = 25 m\nh2 = 40 m\n相差 15 m" }, dot = { type: "point", x: 650, y: 750 };
  const arrow = (label, x) => ({ type: "arrow", from: [x, 750], to: [x, 650], label }), said = "讲一下这道竖直上抛题，并画出运动过程示意图。";
  assert.match(figureMissing([work, arrow("v0 = 30 m/s", 650), arrow("g = 10 m/s²", 700), dot], said), /none that says anything/);
  assert.equal(figureMissing([work, arrow("v0 = 30 m/s", 650), arrow("h = 40 m", 700), dot], said), "");
  assert.equal(figureMissing([work, arrow("F = 10 N", 650), arrow("G = 20 N", 700), dot], "画出受力示意图"), "", "forces need no places");
  const words = [{ tokens: [["解答区", 400, 300, 60, 20]] }], name = { type: "text", text: "解答区", x: 415, y: 319 };
  assert.deepEqual(strayItems([name, work], words), [work]);
  assert.equal(strayItems([name, dot], words).length, 2, "without working it may be what was asked for");
});

test("the way said in words alone is marked between the one pair of places that far apart", () => {
  const rise = (...at) => ({ type: "track", dir: "up", unit: "m", stops: at.map((v) => ({ at: v, label: "" })), spans: [] });
  const spans = (t, text) => stretchFromWorking([t, { type: "text", text }])[0].spans;
  const said = "解：hₙ = v₀ - g(n - 1/2)\nh₂ = 15 m\n小球在第2秒内上升的距离是 15 m。\n故选 B。";
  assert.deepEqual(spans(rise(0, 25, 40, 45), said), [{ from: 25, to: 40, label: "15 m" }]);
  assert.deepEqual(spans(rise(0, 10, 25, 40), said), [], "two pairs are 15 m apart");
  assert.deepEqual(spans(rise(0, 25, 40), "第2秒内的平均速度是 15 m/s。\n第3秒末\n完"), []);
});

test("the working is kept once when the second call has it inside an object; words the planner broke are whole again", () => {
  const t = "思路：\n1. 先求时间\n2. 再求距离";
  assert.equal(keepWorking([{ text: { x: 1, y: 2, text: t } }], { items: [{ type: "text", text: t }] }).length, 1);
  assert.equal(shown("第3秒内下落\n距离 25 m"), "第3秒内下落距离 25 m");
  assert.deepEqual(whole(["2. 第 3 秒内下落距离等于前 3 秒", "    的总位移减去前 2 秒的总位移："]).length, 1);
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
