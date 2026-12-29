// The place a question asks to have marked on its figure (macOS, 2026-12-27). Made-up questions.
import assert from "node:assert/strict";
import test from "node:test";
import { placeFromHand, placeMissing, stretchFromWorking } from "../src/point/asked-place.js";
import { dataItem } from "../src/point/data-items.js";
import { mathText, signs } from "../src/point/mathtext.js";
import { drawTrack, trackSize } from "../src/point/track.js";
import { tidyItems } from "../src/point/tidy-items.js";

const track = (...stops) => ({ type: "track", dir: "right", unit: "km", name: "", stops, spans: [] });
const ends = track({ at: 0, label: "甲地 (客车) 50 km/h" }, { at: 240, label: "乙地 (货车) 30 km/h" });
const line = { type: "line", from: [400, 600], to: [800, 600] }, working = { type: "text", text: "1. 50 + 30 = 80 km\n2. 240 ÷ 80 = 3 小时\n3. 3 小时后相遇" };
const page = (...l) => l.map((t) => ({ tokens: [[t, 0, 0, 10, 10]] }));

test("a named point of the line drawn beside the track is a stop of it, at the value the numbers give", () => {
  const point = { type: "point", x: 651, y: 600, label: "相遇点" }, out = placeFromHand([line, ends, point, working]); // 150.6 by hand, 50 × 3 by the working
  assert.deepEqual(out.find((it) => it.type === "track").stops.map((s) => [s.at, s.label.slice(0, 3)]), [[0, "甲地 "], [150, "相遇点"], [240, "乙地 "]]);
  assert.equal(out.includes(point), false);
});

test("a point whose value nothing gives, or off the line, stays out of the track", () => {
  for (const p of [{ x: 700, y: 600 }, { x: 650, y: 660 }]) assert.equal(placeFromHand([line, ends, { type: "point", label: "相遇点", ...p }, working]).find((it) => it.type === "track").stops.length, 2);
});

test("a track without the point the page asks for goes back, once it has it nothing is said", () => {
  const words = page("(1) 几小时后相遇？", "(2) 在线段图上标出相遇点。");
  assert.match(placeMissing([ends, working], words), /"相遇点"/);
  assert.equal(placeMissing([track(...ends.stops, { at: 150, label: "相遇点" }), working], words), "");
  assert.equal(placeMissing([ends], page("画数轴，标出原点和正方向。")), "");
  assert.equal(placeMissing([ends], page("画出线段图。")), "");
  assert.equal(placeMissing([working], words), "", "no track, nothing to add it to");
});

test("characters written as codes are the characters wherever they stand", () => {
  assert.deepEqual(signs({ stops: [{ at: 1, label: "\\u76f8\\u9047" }], x: 3 }), { stops: [{ at: 1, label: "相遇" }], x: 3 });
  assert.equal(tidyItems({ items: [{ type: "track", dir: "right", stops: [{ at: 0, label: "\\u7532" }, { at: 2, label: "\\u4e59" }] }] }).items[0].stops[1].label, "乙");
});

test("half a character is left out: the Windows app drew nothing of a board that had one", () => {
  assert.equal(signs("\\u76f8\\u9047\\u70b9\\udf2e\\u5728"), "相遇点在");
  assert.equal(signs("\\ud83d\\ude00 ok"), "\u{1f600} ok", "a whole pair stays");
  assert.equal(mathText("(2) 相遇点\\udf2e\\u5728线段图上"), "(2) 相遇点在线段图上");
  assert.equal(mathText("相遇点\udf2e在"), "相遇点在");
});

test("a stretch that says its length in metres gives the places their unit", () => {
  const it = (label) => dataItem({ type: "track", dir: "up", unit: 5, stops: [{ at: 0, label: "0s 30m/s" }, { at: 25, label: "1s 20m/s" }, { at: 40, label: "2s 10m/s" }], spans: [{ from: 25, to: 40, label }] }, 0, { again: true }).item;
  assert.equal(it("Δh=15m").unit, "m");
  assert.equal(it("Δh=12m").unit, "", "a length that is not the stretch's says nothing");
});

test("a fall without a stretch gets the way its working ends with", () => {
  const fall = (more) => ({ type: "track", dir: "down", unit: "m", name: "h", stops: [{ at: 0, label: "t=0" }, { at: 20, label: "t=2s" }, { at: 45, label: "t=3s" }], spans: [], ...more }), say = (text) => ({ type: "text", text });
  const of = (it, text) => stretchFromWorking([it, say(text)]).find((o) => o.type === "track").spans;
  assert.deepEqual(of(fall(), "h_3 - h_2\n= 45 m - 20 m = 25 m"), [{ from: 20, to: 45, label: "25 m" }]);
  assert.deepEqual(of(fall(), "\\Delta h = 45 - 20 = 25m"), [{ from: 20, to: 45, label: "25 m" }]);
  assert.deepEqual(of(fall(), "v = 45 - 20 = 25 m/s"), [], "a speed is no way");
  assert.deepEqual(of(fall(), "45 m - 5 m = 40 m"), [], "5 m is no place of it");
  const own = [{ from: 0, to: 20, label: "20 m" }];
  assert.equal(of(fall({ spans: own }), "45 m - 20 m = 25 m"), own, "its own stretch stays");
  assert.deepEqual(of(fall({ dir: "right" }), "45 m - 20 m = 25 m"), []);
});

test("a place keeps its number beside a name with a speed of the same digits", () => {
  const t = { type: "track", dir: "down", unit: "m", name: "", stops: [{ at: 0, label: "t=0s" }, { at: 20, label: "t=2s, v=20m/s" }, { at: 45, label: "t=3s, 45m" }], spans: [] }, z = trackSize(t, 16, 1);
  const rows = drawTrack(t, { x: 0, y: 0, w: z.maxW, h: z.maxH }, { size: 16, k: 1 }).texts.map((q) => q.lines.join(" "));
  assert.ok(rows.includes("20 m") && !rows.includes("45 m"), rows.join(" | "));
});

test("a way given by the names of its places goes between the one pair that far apart", () => {
  const rise = (...at) => ({ type: "track", dir: "up", unit: "m", stops: at.map((v) => ({ at: v, label: "" })), spans: [] }), of = (it, text) => stretchFromWorking([it, { type: "text", text }]).find((o) => o.type === "track").spans;
  assert.deepEqual(of(rise(0, 25, 40), "距离 \\Delta h = h_2 - h_1 = 15 m"), [{ from: 25, to: 40, label: "15 m" }]);
  assert.deepEqual(of(rise(0, 25, 40, 55), "\\Delta h = h_2 - h_1 = 15 m"), [], "two such pairs");
  assert.deepEqual(of(rise(0, 25, 40), "\\Delta v = v_2 - v_1 = 15 m/s"), []);
});
