// Places of a fall or a throw put in from the working, and answers without their working (macOS, 2026-12-27). Made-up questions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { namedBrackets } from "../src/point/choice-answer.js";
import { axisNames } from "../src/point/axis-names.js";
import { dataItem, foldSpans } from "../src/point/data-items.js";
import { figureFault } from "../src/point/figure-truth.js";
import { resultMissing, workingMissing } from "../src/point/hand-drawn.js";
import { placesAt, placesForTimes } from "../src/point/time-places.js";

const say = (text) => ({ type: "text", text }), stops = (...a) => a.map(([at, label]) => ({ at, label }));
const at = (list) => placesForTimes(list).find((it) => Array.isArray(it.stops))?.stops.map((s) => [s.at, s.label]);
const FALL = say("前3秒的距离：\nh_3 = \\frac{1}{2} \\times 10 \\times 3^2 = 45 m\n前2秒的距离：\nh_2 = 20 m\n第3秒内：\n\\Delta h = 45 - 20 = 25 m");

test("the working's places for each time, however it names the time", () => {
  const got = (t) => [...placesAt([say(t)])].map(([k, v]) => [k, ...v]);
  assert.deepEqual(got("t = 2s 时：\nh = 5 × 4 = 20 m"), [[2, 20]]);
  assert.deepEqual(got("计算 t=1s 时的位移 h_1\n计算 t=2s 时的位移 h_2\nh_1 = 30 - 5 = 25m\nh_2 = 60 - 20 = 40m"), [[1, 25], [2, 40]]);
  assert.deepEqual(got("h_{3\\text{s}} = 5 × 9 = 45 m"), [[3, 45]]);
  assert.deepEqual(got("h(1) = 30(1) - 5(1)²\n= 25 m"), [[1, 25]]);
  assert.deepEqual(got("第2秒内：\nΔh = 40 - 25 = 15 m\nt=1s 到 t=2s 上升 = 15 m\nv = 10 m/s"), [], "a way between two places is none");
});

test("a track of times gets the places of its working, with its stretches", () => {
  const track = { type: "track", dir: "down", unit: "s", stops: stops([0, "t=0s"], [1, "t=1s"], [2, "t=2s"], [3, "t=3s"]), spans: [{ from: 2, to: 3, label: "25 m" }] };
  const out = placesForTimes([track, FALL])[0];
  assert.deepEqual(out.stops.map((s) => s.at), [0, 20, 45], "1 s, which the working never gives, is left out");
  assert.deepEqual([out.unit, out.spans[0].from, out.spans[0].to], ["m", 20, 45]);
  assert.equal(dataItem(out, 0).item.stops.length, 3, "nothing to send back");
  assert.deepEqual(at([{ type: "track", dir: "down", stops: stops([0, "0"], [2, "2"], [3, "3, v=30 m/s"]) }, FALL]), [[0, "t = 0 s"], [20, "t = 2 s"], [45, "t = 3 s, v=30 m/s"]]);
});

test("a track is left as it is when the working does not settle it", () => {
  const keep = (it, text = FALL) => assert.deepEqual(at([it, text]), it.stops.map((s) => [s.at, s.label]));
  keep({ type: "track", dir: "down", stops: stops([0, "t=0"], [1, "t=1s, v=10m/s"], [2, "t=2s"], [3, "t=3s"]) });
  keep({ type: "track", dir: "right", unit: "s", stops: stops([0, "t=0s"], [2, "t=2s"], [3, "t=3s"]) });
  keep({ type: "track", dir: "down", unit: "m", stops: stops([0, "t=0s"], [20, "t=2s"], [45, "t=3s"]) });
  keep({ type: "track", dir: "down", stops: stops([0, "t=0s"], [2, "t=2s"], [3, "t=3s"]) }, say("think\nof it"));
});

test("a place beside the stops is a stop, an upright underline beside a track is nothing", () => {
  const out = placesForTimes([{ type: "track", at: 45, label: "t=3s, h=45m", stops: stops([0, "t=0"], [20, "t=2s, h=20m"]) }, { type: "underline", from: [500, 400], to: [500, 600] }]);
  assert.deepEqual([out.length, out[0].stops.map((s) => s.at)], [1, [0, 20, 45]]);
});

test("stretches named by the moments 0 s, 1 s and 2 s give them to the places", () => {
  const it = dataItem({ type: "track", dir: "up", unit: "m", stops: stops([0, "x=0m"], [25, "x=25m"], [40, "x=40m"]), spans: [{ from: 0, to: 25, label: "0s" }, { from: 25, to: 40, label: "1s" }] }).item;
  assert.deepEqual([it.spans.length, it.stops.map((s) => s.label)], [0, ["0s, x=0m", "1s, x=25m", "x=40m"]]);
});

test("a value is no name of an axis", () => {
  const name = (n) => dataItem({ type: "track", dir: "up", unit: "m", name: n, stops: stops([0, "ground"], [25, "t=1s"]) }).item.name;
  assert.deepEqual([name("v_0=30m/s"), name("h")], ["", "h"]);
});

test("an answer alone goes back when the working was asked for, not after a drawing of this run", () => {
  const ring = [{ type: "circle", text: "B." }], said = "讲一下这道题，写出解题思路，并画出示意图";
  assert.match(workingMissing(ring, said), /only the answer/);
  assert.equal(workingMissing(ring, said, true), "");
  assert.equal(workingMissing(ring, "圈出正确答案"), "");
  assert.deepEqual(namedBrackets([{ shape: "underline", text: ")", label: "25 m", x: 80, y: 525 }]), [{ type: "text", text: "25 m", x: 80, y: 525 }]);
});

test("working that only says the question's numbers again works nothing out", () => {
  const page = [{ tokens: [["骑行 10 min 走 2 km，停 5 min，再走 3 km。求平均速度。", 0, 0, 100, 20]] }], said = "写出解题思路";
  assert.match(resultMissing([say("第一段：t_1 = 10 min\ns_1 = 2 km\n第二段：t_2 = 5 min")], page, said), /never works it out/);
  assert.equal(resultMissing([say("总路程 2 + 3 = 5 km\n时间 = 25 min\nv = 5 / 25 = 0.2")], page, said), "");
  assert.equal(resultMissing([say("先看路程\n再看时间\n差 = 5 - 3 = 2 km")], page, said), "", "a worked-out value may be a number of the page");
});

test("a value the page asks for that the working only announces goes back", () => {
  const page = [{ tokens: [["(2)求这段时间内汽车行驶的总距", 0, 0, 100, 20]] }, { tokens: [["离。车速为 20 m/s。", 0, 30, 100, 20]] }], said = "写出解题思路";
  assert.match(resultMissing([say("1. 反应时间 0.5 s\n2. 刹车时间 t = 20 / 5 = 4 s\n3. 计算得出总距离。")], page, said), /never works it out/);
  assert.equal(resultMissing([say("1. 刹车时间 t = 20 / 5 = 4 s\n2. 总距离：\n是图像下的面积\n= 10 + 40 = 50 m")], page, said), "");
  const choice = [{ tokens: [["第 3 秒内下落的距离是（ ）", 0, 0, 100, 20]] }, { tokens: [["A. 15 m B. 25 m", 0, 30, 100, 20]] }];
  assert.match(resultMissing([say("h = \\frac{1}{2}gt^2\n代入数据计算。\n所以选 B。")], choice, said), /never works it out/);
  assert.equal(resultMissing([say("h = \\frac{1}{2}gt^2\n45 - 20 = 25 m\n所以选 B。")], choice, said), "");
});

test("an axis of time takes its unit beside a speed in m/s; a graph of stops is a track; a track without its type is one", () => {
  const g = dataItem({ type: "graph", xname: "t", yname: "v", yunit: "m/s", points: [[0, 20], [0.5, 20], [4.5, 0]] }).item;
  assert.equal(axisNames([g, say("经过 0.5 s 后刹车\n总时间 = 4.5 s")])[0].xAxis.text, "t (s)");
  assert.equal(dataItem({ type: "graph", dir: "down", stops: stops([0, "h=0m"], [5, "h=5m"], [20, "h=20m"]) }).item.type, "track");
  const [one, ...rest] = foldSpans([{ dir: "up", stops: stops([0, "0"], [1, "1s"], [2, "2s"]) }, { dir: "up", spans: [{ from: 1, to: 2, label: "15 m" }] }]);
  assert.deepEqual([one.type, one.spans.length, rest.length], ["track", 1, 0]);
});

test("places named only by their numbers get their times; loose arrows beside worked-out places go back", () => {
  const throwUp = say("h(1) = 30(1) - 5(1)² = 25 m\nh(2) = 30(2) - 5(2)² = 40 m\nSo B");
  const [, t] = placesForTimes([throwUp, { type: "track", dir: "up", unit: "m", stops: stops([0, "0 (ground)"], [25, "25"], [40, "40"]) }]);
  assert.deepEqual(t.stops.map((s) => s.label), ["0 (ground)", "t = 1 s", "t = 2 s"]);
  const up = (y) => ({ type: "arrow", from: [610, y + 100], to: [610, y] });
  assert.match(figureFault([throwUp, up(650), up(500), { type: "text", text: "g = 10 m/s²", x: 670, y: 600 }]), /25 m at 1 s, 40 m at 2 s/);
  assert.equal(figureFault([throwUp, up(650), up(500), { type: "text", text: "40 m", x: 670, y: 500 }]), "");
});

test("places named by their numbers get their times when only the name says metres", () => {
  const text = say("h(1) = 30 - 5 = 25m\nh(2) = 60 - 20 = 40m"), it = (more) => ({ type: "track", dir: "up", stops: stops([0, "0"], [25, "25"], [40, "40"]), ...more });
  assert.deepEqual(at([it({ unit: 10, name: "h/m" }), text]), [[0, "0"], [25, "t = 1 s"], [40, "t = 2 s"]]);
  assert.deepEqual(at([it({ unit: "km", name: "h/m" }), text])[1], [25, "25"]);
});
