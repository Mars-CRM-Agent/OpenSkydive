// What a planner leaves beside its answer, axes given as tracks without a type, times given for places (macOS, 2026-12-27).
import { test } from "node:test";
import assert from "node:assert/strict";
import { graphMissing, stretchFromWorking } from "../src/point/asked-place.js";
import { dataItem } from "../src/point/data-items.js";
import { foldAxes } from "../src/point/fold-axes.js";
import { drawnByHand, figureMissing, graphFromHand } from "../src/point/hand-drawn.js";
import { trackFromTimes } from "../src/point/hand-path.js";
import { strayItems } from "../src/point/stray-items.js";
import { placesAt, placesForTimes } from "../src/point/time-places.js";

const line = (t) => ({ tokens: [[t, 0, 0, 400, 26]] }), PAGE = [line("(1) 画出从发现障碍物到停下的 v-t 图像。"), line("(2) 求这段时间内汽车行驶的总距离。")];
const graph = { type: "graph", lines: [{ points: [[0, 20], [4.5, 0]] }] };

test("a small box round the answer's own letter goes, a box round something else stays", () => {
  const letter = { type: "text", text: "B", x: 80, y: 525 }, own = { type: "rect", x: 70, y: 520, w: 36, h: 32 }, other = { type: "rect", x: 200, y: 520, w: 36, h: 32 };
  assert.deepEqual(strayItems([letter, own, other], PAGE), [letter, other]);
  assert.deepEqual(strayItems([{ ...own, text: "B" }, letter], PAGE).length, 2);
  assert.deepEqual(strayItems([own], PAGE), [own]);
});

test("a number that numbers nothing goes, an answer 1 stays", () => {
  const keep = [{ type: "text", text: "1", x: 5, y: 5 }, { type: "text", text: "1.", q: "3" }, { type: "text", text: "1. 先求时间" }];
  assert.deepEqual(strayItems([...keep, { text: "1.", x: 242, y: 595 }], PAGE), keep);
});

test("beside a figure, a line under a sentence the page does not have is that sentence", () => {
  const said = { type: "underline", text: "(2) 此阶段总距离为 50 m。", from: [388, 443], to: [831, 443] }, printed = { type: "underline", text: "(2) 求这段时间内汽车行驶的总距离", from: [60, 443], to: [331, 443] };
  assert.deepEqual(strayItems([graph, said, printed], PAGE).slice(1), [{ type: "text", text: said.text, x: 388, y: 443 }, printed]);
  assert.deepEqual(strayItems([said, printed], PAGE), [said, printed], "no figure: a mark");
  assert.deepEqual(strayItems([graph, said], null), [graph, said], "the page was not read");
});

test("two axes without a type and the line in their values are one graph", () => {
  const items = [{ type: "polyline", label: "v-t 图像", points: [[0, 20], [0.5, 20], [4.5, 0]] }, { unit: "m/s", dir: "up", name: "v", stops: [{ at: 0, label: "0" }, { at: 20, label: "20" }] }, { name: "t", unit: "s", dir: "right", stops: [{ at: 0.5, label: "0.5s" }, { at: 4.5, label: "4.5s" }] }];
  const out = foldAxes(items);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "graph");
  assert.deepEqual([out[0].xname, out[0].xunit, out[0].yname, out[0].yunit], ["t", "s", "v", "m/s"]);
});

test("stops at their times whose labels have the places stand at the places", () => {
  const stops = [[0, "0m (t=0)"], [1, "5m (t=1)"], [2, "20m (t=2)"], [3, "45m (t=3)"]].map(([at, label]) => ({ at, label }));
  const [it] = placesForTimes([{ type: "track", dir: "down", stops, spans: [{ from: 2, to: 3, label: "25m" }] }]);
  assert.deepEqual(it.stops.map((s) => s.at), [0, 5, 20, 45]);
  assert.deepEqual([it.unit, it.spans[0].from, it.spans[0].to], ["m", 20, 45]);
  const [up] = placesForTimes([{ type: "track", dir: "up", stops: [[0, "0m (t=0)"], [1, "25m (t=1)"], [5, "25m (t=5)"]].map(([at, label]) => ({ at, label })) }]);
  assert.deepEqual(up.stops.map((s) => s.at), [0, 1, 5], "one place at two times is left as it is");
});

test("the working alone, sent again after its figure was asked for, goes back once more", () => {
  const items = [{ type: "text", text: "解题思路：\n1. x1 = 10 m\n2. x2 = 40 m\n3. x = 50 m" }], said = "写出解题思路，并画出v-t示意图";
  assert.match(drawnByHand(items, { back: true, said }), /^the figure the user asked for is not among your items\. A graph is one item/);
  assert.equal(drawnByHand(items, { back: true, said, drawn: true }), "", "the figure is on the screen already");
  assert.equal(drawnByHand(items, { back: true, said: "写出解题思路" }), "");
  assert.equal(drawnByHand([...items, graph], { back: true, said }), "");
});

test("beside a figure, words that only point at it and a line under the answer area's name go, and a colour at the working's end", () => {
  const near = [{ type: "text", text: "(如图所示)", x: 55, y: 639 }, { type: "underline", text: "解答区", from: [388, 400], to: [424, 400] }], work = { type: "text", text: "1. a\n2. h = 45 - 20 = 25 m。, purple" };
  assert.deepEqual(strayItems([graph, ...near, work], PAGE), [graph, { ...work, text: "1. a\n2. h = 45 - 20 = 25 m。" }]);
  assert.deepEqual(strayItems([...near, { type: "text", text: "red, blue" }], PAGE), [...near, { type: "text", text: "red, blue" }]);
});

const WORK = { type: "text", text: "h_3 = 1/2 × 10 × 3^2 = 45 m\nh_2 = 1/2 × 10 × 2^2 = 20 m\nh_3 - h_2 = 45 m - 20 m = 25 m" };

test("a stretch named by the place it starts from gets its own length", () => {
  const { item } = dataItem({ type: "track", dir: "down", stops: [{ at: 0, label: "0s (0m)" }, { at: 20, label: "2s (20m)" }, { at: 45, label: "3s (45m)" }], spans: [{ from: 0, to: 20, label: "0 m" }, { from: 20, to: 45, label: "20 m" }] }, 0);
  assert.deepEqual(stretchFromWorking([WORK, item])[1].spans.map((p) => p.label), ["20 m", "25 m"]);
  const own = { ...item, spans: [{ from: 0, to: 20, label: "h₂" }, { from: 20, to: 45, label: "7 m" }] };
  assert.deepEqual(stretchFromWorking([own])[0].spans, own.spans, "other words and numbers stay");
});

test("a stop that says the way before it, not its place, keeps its time only", () => {
  const { item } = dataItem({ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "0s" }, { at: 20, label: "2s" }, { at: 45, label: "3s (25m)" }] }, 0);
  const out = stretchFromWorking([WORK, item])[1];
  assert.equal(out.stops[2].label, "3s");
  assert.deepEqual(out.spans, [{ from: 20, to: 45, label: "25 m" }]);
});

test("dots under each other named by their times are a track of the working's places", () => {
  const dot = (y, label, k = "label") => ({ type: "point", x: 500, y, open: true, [k]: label });
  const out = trackFromTimes([WORK, dot(400, "t=0, v=0, y=0", "text"), dot(400, "t=1s"), dot(520, "t=2s"), dot(765, "t=3s"), { type: "line", from: [510, 520], to: [510, 765], dashed: true }]);
  assert.deepEqual(out.map((it) => it.type), ["text", "track"]);
  assert.deepEqual([out[1].dir, out[1].stops.map((s) => s.at)], ["down", [0, 20, 45]]);
  const two = [WORK, dot(400, "0s"), dot(520, "2s")];
  assert.deepEqual(trackFromTimes(two), two);
});

test("the way between two places is no place, even where it is called h₃", () => {
  assert.equal(placesAt([{ type: "text", text: "h_{3} = h_{3s} - h_{2s}\n= 1/2 × 10 × 3^{2} - 1/2 × 10 × 2^{2}\n= 45 - 20\n= 25 m" }]).size, 0);
});

test("places the working has are shown with their values, though the track had no unit", () => {
  const { item } = dataItem({ type: "track", dir: "down", unit: 0, stops: [{ at: 0, label: "0s" }, { at: 20, label: "2s" }, { at: 45, label: "3s" }] }, 0);
  const out = stretchFromWorking([WORK, item])[1];
  assert.deepEqual([out.unit, out.bare], ["m", undefined]);
});

test("many points along a line of straight parts are its turns only, a curve keeps its points", () => {
  const car = [[0, 20], [0.1, 20], [0.3, 20], [0.5, 20], [1, 17.5], [1.5, 15], [2, 12.5], [2.5, 10], [3, 7.5], [4, 2.5], [4.5, 0]], curve = Array.from({ length: 11 }, (_, i) => [i, i * i]);
  const points = (p) => dataItem({ type: "graph", points: p }, 0).item.lines[0].points;
  assert.deepEqual(points(car), [[0, 20], [0.5, 20], [4.5, 0]]);
  assert.deepEqual(points(curve), curve);
  assert.deepEqual(points([[-1, -1], [0, 1], [1, 3]]), [[-1, -1], [0, 1], [1, 3]], "few points were chosen");
});

test("a question's number is no answer to it", () => {
  const out = strayItems([{ type: "text", text: "解题思路：\n1. 受力分析" }, { type: "text", text: "(1)", q: "(1)" }, { type: "text", text: "a = 3 m/s²", q: "(2)" }], null);
  assert.deepEqual(out.map((it) => it.text), ["解题思路：\n1. 受力分析", "a = 3 m/s²"]);
});

test("an arrow and its start given twice are no diagram, the second time either", () => {
  const throwUp = [{ type: "text", text: "解题思路：\n1. h₁ = 25 m\n2. h₂ = 40 m\n3. 40 - 25 = 15 m" }, { type: "arrow", from: [250, 750], to: [250, 400] }, { type: "point", x: 250, y: 750 }, { type: "point", x: 250, y: 750, label: "v₀ = 30 m/s" }, { type: "text", x: 200, y: 575, text: "上升过程" }];
  assert.match(figureMissing(throwUp, "讲一下解题思路，画出示意图"), /figure/);
  assert.match(drawnByHand(throwUp, { back: true, said: "讲一下解题思路，画出示意图" }), /not among your items/);
  assert.equal(figureMissing(throwUp, "讲一下解题思路"), "");
});

test("a stretch says how long it is, not a name the working has for another length", () => {
  const work = { type: "text", text: "前3s下落：h₃ = ½×10×3² = 45m。\n前2s下落：h₂ = ½×10×2² = 20m。\n第3s内距离：h₃ - h₂ = 25m。" };
  const label = (text) => stretchFromWorking([work, dataItem({ type: "track", dir: "down", unit: "m", name: "s", stops: [{ at: 0, label: "t=0" }, { at: 20, label: "t=2s" }, { at: 45, label: "t=3s" }], spans: [{ from: 20, to: 45, label: text }] }, 0).item])[1].spans[0].label;
  assert.equal(label("h₃"), "25 m");
  assert.equal(label("Δh"), "Δh = 25 m");
  assert.equal(label("第3秒内下落距离"), "第3秒内下落距离 25 m");
  assert.equal(label("25"), "25 m");
  for (const kept of ["第3秒内 (25m)", "Δh = 25 m", "25 m"]) assert.equal(label(kept), kept);
});

test("the axis of time alone is no graph of a page that asks for one, a path is a figure", () => {
  const track = (o) => dataItem({ type: "track", ...o }, 0, { again: true }).item, time = track({ dir: "right", stops: [{ at: 0.5, label: "0.5s" }, { at: 4.5, label: "4.5s" }] });
  assert.match(graphMissing([time], PAGE), /asks for a graph/);
  assert.equal(graphMissing([time], [line("在时间轴上标出两个时刻。")]), "");
  assert.equal(graphMissing([track({ dir: "down", unit: "m", stops: [{ at: 0, label: "0 s" }, { at: 20, label: "2 s" }] })], PAGE), "");
  assert.equal(graphMissing([time, graph], PAGE), "");
});

test("a graph by hand with a low upright axis is read back into its values", () => {
  const t = (text, x, y) => ({ type: "text", text, x, y, size: 14 });
  const out = graphFromHand([{ type: "polyline", points: [[452, 700], [502, 700], [802, 760]] }, { type: "arrow", from: [452, 760], to: [802, 760] }, { type: "arrow", from: [452, 760], to: [452, 690] }, t("v (m/s)", 462, 690), t("t (s)", 792, 740), t("20", 432, 700), t("0.5", 492, 770), t("4.5", 792, 770)], { norm: "live", image: { width: 1600, height: 1000 } });
  assert.deepEqual(out.find((it) => it.type === "graph")?.lines[0].points, [[0, 20], [0.5, 20], [4.5, 0]]);
});
