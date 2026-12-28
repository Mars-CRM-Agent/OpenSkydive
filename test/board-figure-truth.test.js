import assert from "node:assert/strict";
import { test } from "node:test";
import { dataItem } from "../src/point/data-items.js";
import { figureFault, placesByName, plainNames } from "../src/point/figure-truth.js";

const item = (raw) => dataItem(raw).item, text = (t) => ({ type: "text", text: t });

test("a graph over time starts at time 0, any other may start where it likes", () => {
  const g = (xname, xunit, x) => item({ type: "graph", xname, xunit, yname: "v", yunit: "m/s", points: [[x, 20], [4.5, 0]] });
  assert.match(figureFault([g("t", "s", 0.5)]), /begins at 0.5/);
  assert.match(figureFault([g("t/s", undefined, 0.5)]), /begins at 0.5/);
  assert.equal(figureFault([g("t", "s", 0)]), "");
  assert.equal(figureFault([g("U", "V", 0.5)]), "");
});

test("a place on a track is the one the working has for its time", () => {
  const work = text("t=1s时，h₁ = 30 - 5 = 25m。\nt=2s时，h₂ = 60 - 20 = 40m。\nΔh = 40 - 25 = 15m。\nt=1s到t=2s上升 = 15 m\nt=3s时，v = 30 - 30 = 0 m/s");
  const track = (at2) => item({ type: "track", dir: "up", unit: "m", stops: [{ at: 0, label: "t=0s" }, { at: 25, label: "t=1s" }, { at: at2, label: "t=2s" }, { at: 45, label: "t=3s" }] });
  assert.match(figureFault([work, track(15)]), /"t=2s" at 15, and your working has 40 m/);
  assert.equal(figureFault([work, track(40)]), "");
  assert.equal(figureFault([text("思路"), track(15)]), "");
});

test("places that are none of the working's values go back", () => {
  const fall = (...at) => item({ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "t=0" }, ...at.map((v, n) => ({ at: v, label: `t=${n + 1}s` }))] });
  assert.match(figureFault([text("h(3s) = 5 × 9 = 45 m\nh(2s) = 5 × 4 = 20 m"), fall(1, 4, 9)]), /has 20 m there|has 45 m there/);
  assert.match(figureFault([text("前3秒：5 × 9 = 45 m\n前2秒：5 × 4 = 20 m"), fall(1, 4, 9)]), /has 20 m there|has 45 m there/);
  assert.equal(figureFault([text("前3秒：5 × 9 = 45 m\n前2秒：5 × 4 = 20 m"), fall(5, 20, 45)]), "");
});

test("stray foreign words leave the names of a figure for a request in Chinese", () => {
  const track = item({ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "0 (t=0s) Finance" }, { at: 20, label: "ground" }, { at: 45, label: "v_max 5 hours" }] });
  const names = (o) => plainNames([track], o)[0].stops.map((s) => s.label);
  assert.deepEqual(names({ said: "画出示意图" }), ["0 (t=0s)", "", "v_max 5 hours"]);
  assert.equal(names({ said: "draw the fall" })[1], "ground");
  assert.equal(names({ said: "画出示意图，标出 ground" })[1], "ground");
});

test("a track of pairs with two named axes is a graph, and (y/m) is a name with its unit", () => {
  const made = item({ type: "track", xname: "t", xunit: "min", yname: "s", yunit: "km", points: [[0, 0], [10, 2], [15, 2], [25, 5]] });
  assert.deepEqual([made.type, made.lines[0].points.length, made.xAxis.text], ["graph", 4, "t (min)"]);
  assert.equal(item({ type: "track", dir: "up", unit: "m", name: "上升过程示意图 (y/m)", stops: [{ at: 0, label: "地面" }, { at: 25, label: "t=1s" }] }).unit, "m");
  assert.equal(item({ type: "track", dir: "right", unit: "m/s", name: "v (m/s)", stops: [{ at: 0, label: "A" }, { at: 25, label: "B" }] }).unit, "m/s");
});

test("a stop's name cannot give another place than its own", () => {
  const up = (label, o) => item({ type: "track", dir: "up", unit: "m", stops: [{ at: 0, label: "0" }, { at: 25, label: "t=1s" }, { at: 40, label }], ...o });
  assert.match(figureFault([up("ymax = 45")]), /"ymax = 45" at 40/);
  for (const l of ["h=40m", "y₂ = 40", "Δh = 15 m", "t=2s, v=10m/s", "h = 60 - 20", "x = 8 m/s"]) assert.equal(figureFault([up(l)]), "", l);
  assert.equal(plainNames([up("ymax = 40")], { said: "画出示意图" })[0].stops[2].label, "ymax = 40", "a name before its value is no stray word");
});

test("a track whose every stop names its place is drawn at those places", () => {
  const fall = (...at) => item({ type: "track", dir: "down", stops: at.map((v, n) => ({ at: v, label: `t=${n}s, v=${10 * n}m/s, h=${[0, 5, 20, 45][n]}m` })), spans: [{ from: at[2], to: at[3], label: "第3秒内" }] });
  const got = placesByName([fall(0, 60, 160, 320)])[0];
  assert.deepEqual([got.stops.map((s) => s.at), got.spans.map((s) => [s.from, s.to])], [[0, 5, 20, 45], [[20, 45]]]);
  assert.equal(figureFault([got]), "");
  const one = item({ type: "track", dir: "up", unit: "m", stops: [{ at: 0, label: "0" }, { at: 25, label: "25" }, { at: 40, label: "ymax = 45" }] });
  assert.equal(placesByName([one])[0], one, "one name among numbers goes back instead");
});
