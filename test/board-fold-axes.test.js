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
