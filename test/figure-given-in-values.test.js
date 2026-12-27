// Figures whose values the planner gave right and whose form it did not (four live answers, macOS, 2026-12-27).
import test from "node:test";
import assert from "node:assert/strict";
import { graphMissing, placeMissing, stretchFromWorking } from "../src/point/asked-place.js";
import { clipTo, flatItems } from "../src/point/board-axes.js";
import { figureFault } from "../src/point/figure-truth.js";
import { forceArrows } from "../src/point/hand-drawn.js";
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
