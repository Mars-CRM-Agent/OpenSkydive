// A way drawn by hand with its times, and names a planner writes twice (macOS, 2026-12-27). The questions are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawnByHand, graphFromHand } from "../src/point/hand-drawn.js";
import { trackFromTimes } from "../src/point/hand-path.js";
import { drawTrack } from "../src/point/track.js";

const say = (text, x, y) => ({ type: "text", text, x, y }), arrow = (a, b) => ({ type: "arrow", from: a, to: b });
const LINES = "h(1) = 30(1) - ½(10)(1)²\n= 30 - 5 = 25 m\nh(2) = 60 - 20 = 40 m";
const way = (t1 = "t=1s, v=20m/s", t2 = "t=2s, v=10m/s") => [arrow([600, 750], [600, 600]), say(t1, 610, 600), arrow([600, 600], [600, 450]), say(t2, 610, 450), { type: "point", x: 600, y: 750 }, say("t=0s, v=30m/s", 610, 750)];

test("arrows end to end with times are a track of the places the working gives, whatever order they were drawn in", () => {
  for (const items of [way(), way("t=2s, v=10m/s", "t=1s, v=20m/s")]) {
    const out = trackFromTimes([...items, say(LINES, 100, 450)]), track = out.find((it) => it.type === "track");
    assert.equal(out.length, 2);
    assert.deepEqual([track.dir, track.unit, track.stops.map((s) => [s.at, s.label.slice(0, 4)])], ["up", "m", [[0, "t=0s"], [25, "t=1s"], [40, "t=2s"]]]);
  }
});

test("without places in the working such arrows go back; again only when the times are out of order", () => {
  const right = [...way(), say("think\nof it", 100, 450)], wrong = [...way("t=2s", "t=1s"), say("think\nof it", 100, 450)];
  assert.equal(trackFromTimes(right), right);
  assert.match(drawnByHand(right), /type: "track"/);
  assert.equal(drawnByHand(right, { back: true }), "");
  assert.match(drawnByHand(wrong, { back: true }), /type: "track"/);
});

test("forces from one body are no way", () => {
  const items = [arrow([500, 500], [500, 380]), arrow([500, 500], [500, 620]), say("t=1s", 510, 380), say("t=2s", 510, 620), say("t=3s", 510, 500)];
  assert.equal(trackFromTimes(items), items);
  assert.equal(drawnByHand(items), "");
});

test("an axis's name written by its end as well, and the O, belong to the graph", () => {
  const line = (label, to) => ({ type: "line", from: [400, 750], to, ...(label && { label }) });
  const items = [line("v", [400, 450]), line("t", [700, 750]), { type: "polyline", points: [[400, 510], [440, 510], [680, 750]] }, say("0.5", 430, 765), say("4.5", 670, 765), say("20", 375, 500), say("v/(m/s)", 350, 450), say("t/s", 700, 765), say("O", 380, 760)];
  const [g, ...rest] = graphFromHand(items, null);
  assert.deepEqual([rest.length, g.type, g.yAxis.text, g.xAxis.text, g.marks?.length ?? 0], [0, "graph", "v/(m/s)", "t/s", 0]);
});

test("a place's name breaks after a comma, and values that fit share a row", () => {
  const names = (label) => { const t = { type: "track", dir: "up", unit: "m", stops: [{ at: 0, label: "0" }, { at: 40, label }], spans: [] }; return drawTrack(t, { x: 0, y: 0, w: 190, h: 400 }, { size: 16 }).texts.map((q) => q.lines).find((l) => l[0].startsWith("t")); };
  assert.deepEqual(names("t = 2s, v = 10m/s"), ["t = 2s,", "v = 10m/s"]);
  assert.deepEqual(names("t=0, v=0, h=0"), ["t=0, v=0,", "h=0"]);
});

test("named dots in line with one arrow, past its tip too, are the places of the working", () => {
  const dot = (label, y, x = 404) => ({ type: "point", label, x, y }), up = arrow([404, 747], [404, 500]), text = { type: "text", text: "t_1=1s, h_1 = 30(1) - 5 = 25m\nt_2=2s, h_2 = 60 - 20 = 40m" };
  const of = (...dots) => trackFromTimes([up, ...dots, text]).find((it) => it.type === "track")?.stops.map((s) => [s.at, s.label]);
  assert.deepEqual(of(dot("$v_0=30\\,m/s$", 747), dot("1s", 521), dot("2s", 335), dot("3s", 191)).map((s) => s[0]), [0, 25, 40], "3 s has no place in the working");
  assert.equal(of(dot("v_0=30 m/s", 747), dot("1s", 521, 460), dot("2s", 335, 460)), undefined, "dots beside the arrow are another figure");
  assert.equal(of(dot("1s", 521), dot("2s", 335)), undefined, "two places are too few");
});
