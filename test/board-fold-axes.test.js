// The axes of a graph given again as tracks, and other loose parts beside a figure (macOS, 2026-12-27). Made-up questions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dataItem } from "../src/point/data-items.js";
import { foldAxes } from "../src/point/fold-axes.js";
import { figureMissing } from "../src/point/hand-drawn.js";
import { tidyItems } from "../src/point/tidy-items.js";

const T = { type: "track", dir: "right", unit: "h", name: "t", stops: [{ at: 0, label: "0" }, { at: 2, label: "2h" }, { at: 6, label: "6" }] };
const S = { type: "track", dir: "up", unit: "km", name: "s", stops: [{ at: 0, label: "0" }, { at: 30, label: "30" }] };
const P = [[0, 0], [2, 30], [6, 30]], WORK = { type: "text", text: "One\nTwo\n30/2 = 15" };

test("the axes given again as tracks go into the graph, with their names", () => {
  for (const home of [{ type: "graph", points: P }, { graph: { points: P } }, { type: "polyline", points: P }]) {
    const { items, problems } = tidyItems({ items: [T, S, home, WORK] });
    assert.deepEqual(problems, []);
    assert.deepEqual(items.map((it) => it.type), ["graph", "text"]);
    assert.deepEqual([items[0].xAxis.text, items[0].yAxis.text], ["t (h)", "s (km)"]);
  }
  const [g] = foldAxes([{ type: "graph", xname: "x", yname: "y", points: P }, { ...T, dir: undefined }]);
  assert.equal(g.xname, "x", "names of its own stay");
});

test("a track that says more than its numbers, or has others, stays", () => {
  const g = { type: "graph", points: P };
  for (const t of [{ ...T, stops: [{ at: 0, label: "home" }, { at: 6, label: "school" }] }, { ...T, stops: [{ at: 0 }, { at: 5 }] }, { ...T, spans: [{ from: 0, to: 2, label: "ride" }] }]) assert.equal(foldAxes([g, t]).length, 2);
  assert.equal(foldAxes([{ type: "polyline", points: P }, T]).length, 2, "one axis makes no graph of a stroke");
  assert.equal(foldAxes([T, WORK]).length, 2);
});

test("two axes without their line go back, a number line does not", () => {
  const made = [T, S].map((t) => dataItem(t, 0, { again: true }).item);
  assert.match(figureMissing([...made, WORK], "draw the graph and explain"), /its line is missing/);
  assert.equal(figureMissing([made[0], WORK], "draw a number line diagram and explain"), "");
  assert.equal(figureMissing([...made, WORK], "underline the title"), "");
});

test("a span is a track in both its uses", () => {
  const { items, problems } = tidyItems({ items: [{ type: "span", dir: "up", stops: [{ at: 0, label: "ground" }, { at: 8, label: "2 s (8 m)" }] }, { type: "span", at: 0, to: 8, label: "8 m" }] }, { again: true });
  assert.deepEqual(problems, []);
  assert.equal(items.length, 1);
  assert.equal(items[0].spans[0].label, "8 m");
});

test("times given on the stretches name the places", () => {
  const t = dataItem({ type: "track", dir: "down", unit: "m", stops: [{ at: 0 }, { at: 5 }, { at: 20 }], spans: [{ from: 0, to: 5, label: "t=0s" }, { from: 5, to: 20, label: "t=1s" }, { from: 20, to: 20, label: "t=2s" }] }).item;
  assert.deepEqual([t.stops.map((q) => q.label), t.spans.length], [["t=0s", "t=1s", "t=2s"], 0]);
  assert.equal(dataItem({ type: "track", unit: "m", stops: [{ at: 0 }, { at: 5 }, { at: 20 }], spans: [{ from: 0, to: 5, label: "1 s" }, { from: 5, to: 20, label: "2 s" }] }).item.spans.length, 2, "how long each took");
});

test("a direction with more words, stretches in a track of their own, and times said twice", () => {
  const stops = [{ at: 0, label: "t=0" }, { at: 5, label: "1s" }, { at: 20, label: "2s" }];
  assert.equal(dataItem({ type: "track", unit: "m", dir: "down, 0 s, 0 m", stops }).item.dir, "down");
  assert.equal(dataItem({ type: "track", unit: "m", dir: "向上，从地面", stops }).item.dir, "up");
  const { items } = tidyItems({ items: [{ type: "track", unit: "m", dir: "down", stops }, { type: "track", spans: [{ from: 5, to: 20, label: "15 m" }], label: "the second second" }] });
  assert.deepEqual([items.length, items[0].spans.map((s) => s.label)], [1, ["15 m"]]);
  const twice = dataItem({ type: "track", unit: "m", stops, spans: [{ from: 0, to: 2, label: "t=0s, h=0m" }, { from: 2, to: 9, label: "t=1s, h=5m" }, { from: 9, to: 20, label: "t=2s, h=20m" }] }).item;
  assert.deepEqual([twice.stops.length, twice.spans.length], [3, 0]);
  const real = dataItem({ type: "track", unit: "m", stops, spans: [{ from: 0, to: 0, label: "t=0s (0m)" }, { from: 0, to: 5, label: "1s (5m)" }, { from: 5, to: 20, label: "2s (15m)" }] }).item;
  assert.equal(real.spans.length, 2, "stretches between the places stay");
});

test("a line under empty brackets is left out, and alone it still goes back", () => {
  for (const u of [{ underline: { text: "(  )" } }, { type: "underline", text: "（ ）" }]) assert.equal(tidyItems({ items: [WORK, u] }).items.length, 1);
  assert.equal(tidyItems({ items: [WORK, { type: "underline", text: "(1)" }] }).items.length, 2);
});

test("the same places given as two tracks are one", () => {
  const { items } = tidyItems({ items: [{ track: { stops: [{ at: 0, label: "t=0, h=0" }, { at: 5, label: "t=1s, h=5m" }, { at: 20, label: "t=2s, h=20m" }] } }, { track: { stops: [{ at: 0, label: "0" }, { at: 5, label: "5" }, { at: 20, label: "20" }], spans: [{ from: 5, to: 20, label: "15 m" }], name: "h (m)", dir: "down" } }] });
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].dir, items[0].stops[1].label, items[0].spans.length], ["down", "t=1s, h=5m", 1]);
  assert.equal(tidyItems({ items: [{ type: "track", stops: [{ at: 0, label: "A" }, { at: 5, label: "B" }] }, { type: "track", stops: [{ at: 0, label: "A" }, { at: 6, label: "C" }] }] }).items.length, 2);
});

test("points that carry their values are one track", () => {
  const dot = (at, y, label) => ({ type: "point", at, x: 600, y, label }), up = [dot(0, 800, "t=0s"), dot(25, 550, "t=1s"), dot(40, 400, "t=2s")];
  const { items } = tidyItems({ items: [...up, { type: "arrow", x: 600, y: 550 }] });
  assert.deepEqual([items.length, items[0].type, items[0].dir, items[0].stops.map((s) => s.at)], [1, "track", "up", [0, 25, 40]]);
  assert.equal(tidyItems({ items: up.slice(0, 2) }).items.length, 2, "two are not enough");
  assert.equal(tidyItems({ items: up.map(({ at, ...d }) => d) }).items[0].type, "point", "places of the picture stay");
});

test("a number line given once more with bare numbers is one", () => {
  const abc = { type: "track", stops: [{ at: -3, label: "A" }, { at: 5, label: "B" }, { at: 1, label: "C" }] }, bare = (...v) => ({ type: "track", stops: v.map((at) => ({ at, label: String(at) })) });
  const { items } = tidyItems({ items: [abc, bare(-3, 0, 1, 5)] });
  assert.deepEqual([items.length, items[0].stops.map((s) => s.label).sort()], [1, ["A", "B", "C"]]);
  assert.equal(tidyItems({ items: [abc, bare(-3, 0, 1, 9)] }).items.length, 2, "another range stays");
});
