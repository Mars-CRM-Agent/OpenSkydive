// Words and figures as planners really send them, and what is drawn of them: letters escaped twice, values torn from their
// letters at a row's end, axes and number lines drawn by hand, arrows without ends, a second call without its working
// (macOS, 2026-12-27). The questions are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { textCorners } from "../src/point/board.js";
import { drawChart } from "../src/point/chart.js";
import { choiceAnswers } from "../src/point/choice-answer.js";
import { axisNames } from "../src/point/axis-names.js";
import { dataItem, foldSpans } from "../src/point/data-items.js";
import { drawnByHand, figureMissing, forceArrows, graphFromHand, trackFromHand, workingMissing } from "../src/point/hand-drawn.js";
import { keepWorking } from "../src/point/kept-working.js";
import { mathText } from "../src/point/mathtext.js";
import { wrapLines } from "../src/point/place-note.js";
import { setLine, tight } from "../src/point/set-line.js";
import { drawSketch, sketchSize } from "../src/point/sketch.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { drawTrack, trackSize } from "../src/point/track.js";

const box = (t) => { const c = textCorners(t), xs = c.map((p) => p[0]), ys = c.map((p) => p[1]); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; };
const meet = (a, b) => a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1;
const WORK = { type: "text", text: "First find the time.\nThen find the way.\nIt is 48 m." };

test("signs escaped twice, stars and lowered words are read as what they mean", () => {
  assert.equal(mathText("5 m/s\\u00b2"), "5 m/s²");
  assert.equal(mathText("* 位移公式"), "位移公式");
  assert.equal(mathText("*位移公式"), "位移公式");
  assert.equal(mathText("速度 * 时间"), "速度 × 时间");
  assert.equal(mathText("\\bar{v}"), "v\u0304");
  assert.doesNotMatch(mathText("so\\tv_1 = 3"), /tv/);
});

test("a wrapped label keeps a value whole, with its letter", () => {
  const rows = (l, room) => wrapLines([l], 10, room);
  assert.deepEqual(rows("t=1s, v=10m/s", 55), ["t=1s,", "v=10m/s"]);
  assert.ok(rows("top point (v₁=0 m/s, t=3 s)", 75).some((r) => r.includes("v₁=0 m/s")));
  assert.ok(rows("一共用了 3 小时", 60).some((r) => r.includes("3 小时")));
});

test("a formula does not break before an operator, nor a number before its unit", () => {
  const f = "a = F合 / m = 6 / 2 = 3 m/s²";
  for (const w of [150, 170, 190, 210]) for (const l of setLine(f, 16, w).lines.slice(1)) assert.doesNotMatch(l, /^\s*[/×÷·+−]/, `${w}: ${l}`);
  for (const w of [90, 110, 130]) for (const l of setLine("他们出发以后一共用了 3 小时", 16, w).lines) assert.doesNotMatch(l, /^小时/);
});

test("lines that go on are joined where both fit, numbered steps are not", () => {
  assert.deepEqual(tight(["Distance:", "= 10 m", "2. Then"], 10, 300), ["Distance: = 10 m", "2. Then"]);
  assert.deepEqual(tight(["Distance:", "= 10 m"], 10, 40), ["Distance:", "= 10 m"]);
});

test("a line whose corners are named by their values is a graph of the values", () => {
  const points = [[500, 700], [600, 500], [700, 500], [800, 300]], at = ["(0, 0)", "(10, 2)", "(15, 2)", "(25, 5)"];
  const items = [{ type: "polyline", points }, ...at.map((text, i) => ({ type: "text", text, x: points[i][0] + 10, y: points[i][1] - 10 }))];
  const out = graphFromHand(items, null);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].lines[0].points, [[0, 0], [10, 2], [15, 2], [25, 5]]);
  assert.equal(graphFromHand(items.slice(0, 4), null).some((it) => it.type === "graph"), false, "a corner without values is not guessed");
});

test("a number line drawn by hand is read into its data when its places fit its values", () => {
  const line = { type: "arrow", from: [100, 500], to: [600, 500] }, named = (xs) => [line, ...["A(-3)", "0", "B(5)"].map((text, i) => ({ type: "text", text, x: xs[i], y: 520 }))];
  const track = trackFromHand(named([150, 300, 550]));
  assert.deepEqual(track.map((it) => it.type), ["track"]);
  assert.deepEqual(track[0].stops.map((s) => s.at), [-3, 0, 5]);
  assert.equal(trackFromHand(named([150, 500, 550])).length, 4, "places that do not fit stay as drawn");
});

test("arrows of force without ends go back once, then point the way their names say", () => {
  const items = ["N", "G", "F", "f"].map((label) => ({ type: "arrow", from: [500, 500], label }));
  assert.match(drawnByHand(items), /both its ends/);
  assert.equal(forceArrows(items, "受力示意图")[0].to, undefined);
  assert.deepEqual(forceArrows(items, "受力示意图", { again: true }).map((it) => it.to), [[500, 440], [500, 560], [560, 500], [440, 500]]);
  const lines = [[500, 400], [500, 600], [600, 500]].map((to) => ({ type: "line", from: [500, 500], to }));
  assert.ok(forceArrows(lines, "画出受力示意图").every((it) => it.type === "arrow"));
  assert.ok(forceArrows(lines, "draw a star").every((it) => it.type === "line"));
});

test("a figure without what was asked for goes back", () => {
  const graph = dataItem({ type: "graph", xname: "t", yname: "v", points: [[0, 0], [4, 8]] }).item;
  assert.match(workingMissing([graph], "explain it and draw the graph"), /working/);
  assert.equal(workingMissing([graph, WORK], "explain it and draw the graph"), "");
  assert.equal(workingMissing([graph], "draw the graph"), "");
  assert.match(figureMissing([WORK], "explain it and draw the graph"), /figure/);
});

test("a second call without the working keeps the first one's", () => {
  const second = [{ type: "line", from: [0, 0], to: [9, 9] }], sent = { items: [WORK], why: "an arrow needs both its ends" };
  assert.deepEqual(keepWorking(second, sent), [...second, WORK]);
  assert.equal(keepWorking([WORK], sent).length, 1);
  assert.equal(keepWorking(second, { ...sent, why: "there is no room" }), second);
  assert.equal(keepWorking(second, undefined), second);
});

test("items named loosely are kept for what they hold", () => {
  const [note, arrow, force] = tidyItems({ items: [{ label: "box", x: 500, y: 400 }, { type: "arrowarrow", from: [1, 1], to: [90, 90] }, { type: "arrow", from: [1, 1], to: [90, 1], label: "F=10 N", text: "F=1" }] }).items;
  assert.equal(note.text, "box");
  assert.equal(arrow.type, "arrow");
  assert.deepEqual([force.label, force.text], ["F=10 N", undefined]);
  assert.equal(tidyItems({ items: [{ type: "working", text: "a = 3" }] }).items[0].text, "a = 3");
});

test("a straight line of plain numbers shows where it meets the axes", () => {
  const texts = (o) => drawChart(dataItem({ type: "graph", ...o }).item, { x: 0, y: 0, w: 500, h: 400 }).texts.map((t) => t.lines.join(" "));
  const plain = texts({ points: [[-0.5, -5], [4.5, 5]] });
  assert.ok(plain.includes("2") && plain.includes("−4"), plain.join("|"));
  assert.ok(!plain.includes("−0.5") && !plain.includes("4.5"), plain.join("|"));
});

test("the choice the working ends with wins over a ring on another", () => {
  const lines = [["A. 5 m", 200], ["B. 15 m", 240], ["C. 25 m", 280], ["D. 40 m", 320]].map(([text, y]) => ({ text, tokens: [[text, 100, y, 80, 20]] })), same = { fromX: (v) => v, fromY: (v) => v };
  const work = { type: "text", text: "x₁ = 25 m\nx₂ = 40 m\n故选 B" };
  const out = choiceAnswers([work, { type: "circle", text: "A." }], lines, same);
  assert.deepEqual(out.filter((it) => it.type === "circle").map((it) => it.text), ["B."]);
});

test("an upright track stands its full height in a narrow room, its stops by value", () => {
  const t = dataItem({ type: "track", dir: "up", name: "h", unit: "m", stops: [{ at: 0, label: "start" }, { at: 25, label: "t=1s, v=20m/s" }, { at: 40, label: "t=2s, v=10m/s" }, { at: 45, label: "t=3s, v=0m/s" }], spans: [{ from: 25, to: 40, label: "15 m in the 2nd second" }] }).item;
  const s = trackSize(t, 16, 1), room = { x: 0, y: 0, w: s.minW, h: 420 }, d = drawTrack(t, room), line = d.paths.map((p) => p.pts).filter((p) => p.length === 2 && p[0][0] === p[1][0]);
  assert.ok(Math.max(...line.map((p) => Math.abs(p[0][1] - p[1][1]))) > 300, "the way uses the height");
  const bs = d.texts.map(box);
  bs.forEach((a, i) => { assert.ok(a.x0 >= -1 && a.x1 <= room.w + 1 && a.y0 >= -1 && a.y1 <= room.h + 1, d.texts[i].lines.join(" ")); bs.slice(i + 1).forEach((b, j) => assert.ok(!meet(a, b), `${d.texts[i].lines} / ${d.texts[i + 1 + j].lines}`)); });
});

test("signs as a web page writes them, and a line end of LaTeX inside a line", () => {
  assert.equal(mathText("10 m/s&#xB2; &#215; 3 &lt; 40"), "10 m/s² × 3 < 40");
  assert.equal(mathText("h\\_3 = 45 m"), "h₃ = 45 m");
  assert.equal(mathText("the way\\\\ S = 5 km"), "the way S = 5 km");
});

test("axes are named by a title with both units, or by what changes with what", () => {
  const g = (o) => dataItem({ type: "graph", points: [[0, 20], [8, 100], [12, 100]], ...o }).item, names = (it, said) => { const [q] = axisNames([it], said); return [q.xAxis.text, q.yAxis.text]; };
  assert.deepEqual(names(g({ title: "时间/min, 温度/℃" })), ["时间 (min)", "温度 (℃)"]);
  assert.deepEqual(names(g({ title: "温度(℃) vs 时间(min)" })), ["时间 (min)", "温度 (℃)"]);
  assert.deepEqual(names(g({}), ["画出水温随时间变化的图像。", "20 °C, 8 min, 100 °C, 12 min"]), ["时间 (min)", "水温 (℃)"]);
});

test("names given beside a number line go to its places", () => {
  const out = foldSpans([{ type: "track", stops: [-3, 0, 1, 5].map((at) => ({ at, label: String(at) })) }, { at: -3, label: "A" }, { at: 5, label: "B" }]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].stops.map((s) => s.label), ["A(−3)", "0", "1", "B(5)"]);
});

test("a fall says how far, its times keep their unit, a bracketed unit is no name", () => {
  const only = { type: "track", dir: "down", spans: [{ from: 2, to: 3, label: "the 3rd second" }] };
  assert.match(dataItem(only).problem, /needs its stops/);
  assert.ok(dataItem(only, 0, { again: true }).item);
  const t = dataItem({ type: "track", dir: "up", name: "t/s", stops: [{ at: 1, label: "1 (25m)" }, { at: 2, label: "2 (40m)" }, { at: 3, label: "3 (45m)" }] }).item;
  assert.deepEqual(t.stops.map((s) => [s.at, s.label]), [[25, "1 s (25m)"], [40, "2 s (40m)"], [45, "3 s (45m)"]]);
  const m = dataItem({ type: "track", dir: "down", name: "(m)", unit: 8, stops: [{ at: 0, label: "O" }, { at: 20, label: "A" }] }).item;
  assert.deepEqual([m.name, m.unit], ["", "m"]);
});

test("a choice said twice is written once, with or without a place", () => {
  const lines = [["A. 5 m", 200], ["B. 15 m", 240], ["C. 25 m", 280], ["D. 40 m", 320]].map(([text, y]) => ({ text, tokens: [[text, 100, y, 80, 20]] })), same = { fromX: (v) => v, fromY: (v) => v };
  const work = { type: "text", text: "x₁ = 25 m\nx₂ = 40 m\nx₂ − x₁ = 15 m" };
  for (const extra of [[{ type: "text", text: "解答：B.", x: 90, y: 170 }], [{ type: "text", text: "B" }, { type: "text", text: "B. 15 m" }]]) assert.deepEqual(choiceAnswers([work, ...extra], lines, same).filter((it) => it.choice).map((it) => it.text), ["B"]);
});
