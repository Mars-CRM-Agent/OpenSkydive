// Axes written in the shapes planners use are drawn with their curve (board-axes.js; Windows voice, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardItems, boardCall } from "../src/point/board-mark.js";
import { Verifier } from "../src/agent/verify.js";

const curve = [-3, -2, -1, 0, 1, 2, 3].map((x) => [x, x * x]);
const draw = async (items) => {
  const events = [];
  const r = await boardItems({ items }, (e) => events.push(e), { look: null });
  return { r, board: events.find((e) => e.type === "mark")?.board };
};

test("an origin nested under axes, or as xorigin/yorigin, draws the axes", async () => {
  for (const ax of [{ type: "axes", axes: { origin: [640, 400], unit: 30, xmin: -4, xmax: 4, ymin: -1, ymax: 9 } }, { type: "axes", xorigin: 640, yorigin: 400, unit: 30, xmin: -4, xmax: 4, ymin: -1, ymax: 9 }]) {
    const { r, board } = await draw([ax, { type: "polyline", on: "axes", points: curve }]);
    assert.doesNotMatch(r, /origin\) are required/);
    assert.equal(board.paths.find((p) => p.item === 1).pts.length, 7);
    assert.ok(board.paths.some((p) => p.item === 0), "the axes are drawn");
  }
});

test("axes without ranges take them from their curve, so the curve stays whole", async () => {
  const { board } = await draw([{ type: "axes", x: 640, y: 400, unit: 35 }, { type: "polyline", on: "axes", points: curve }]);
  assert.equal(board.paths.find((p) => p.item === 1).pts.length, 7);
});

test("a curve with no `on` right after axes, in small numbers, is on the axes", async () => {
  const { board } = await draw([{ type: "axes", x: 640, y: 400, unit: 30, xmin: -4, xmax: 4, ymin: -1, ymax: 9 }, { type: "polyline", points: curve }]);
  const c = board.paths.find((p) => p.item === 1);
  assert.deepEqual(c.pts[3], [640, 400], "(0, 0) lands on the origin");
});

test("look: true with items draws them and counts as the change", async () => {
  const events = [];
  const r = await boardCall({ look: true, items: [{ type: "text", x: 300, y: 300, text: "E = mc^2" }] }, (e) => events.push(e), {});
  assert.match(r, /^ok: 1 text block/);
  const v = new Verifier({ said: () => ["画一个函数给我"] });
  v.note([{ call: { id: "m", function: { name: "mark_screen", arguments: JSON.stringify({ look: true, items: [{ type: "text", x: 1, y: 1, text: "y" }] }) } }, text: r }]);
  assert.equal(v.acted, true);
});

test("a graph's formula inside its axes is where it belongs: no second call is asked for", async () => {
  const axes = { type: "axes", origin: [640, 400], unit: 30, xmin: -4, xmax: 4, ymin: -1, ymax: 9 }, line = { type: "polyline", on: "axes", points: curve };
  const { r, board } = await draw([axes, line, { type: "text", on: "axes", x: 2, y: 5.5, text: "y = x^2" }]);
  assert.doesNotMatch(r, /overlaps|Fix now/);
  assert.ok(board.texts.some((t) => t.lines[0] === "y = x²"));
  // Working that is not part of the graph is still named.
  assert.match((await draw([axes, line, { type: "text", x: 600, y: 300, text: "这一段是解题过程，不该压在图上" }])).r, /item 3 \(text\) overlaps item 1 \(axes\)/);
});

test("an answer sent again as a line under itself is the answer; a line under printed words stays a line", async () => {
  const { keepAnswers } = await import("../src/point/tidy-items.js");
  const page = [{ tokens: [["1. 12 + 30 =", 90, 200, 100, 18]] }, { tokens: [["3. 81 ÷ 9 =", 90, 340, 100, 18]] }], state = {};
  const first = [{ type: "text", q: "1", text: "42", x: 179, y: 214 }, { type: "text", q: "3", text: "9", x: 172, y: 349 }, { type: "text", text: "12", x: 90, y: 200 }];
  assert.deepEqual(keepAnswers(first, page, state), first);
  const again = keepAnswers([{ type: "underline", text: "42", x: 179, y: 208, from: [179, 208], to: [180, 208], near: true }, { type: "underline", text: "9", x: 172, y: 347 }, { type: "underline", text: "12", x: 90, y: 210 }], page, state);
  assert.deepEqual(again.map((it) => [it.type, it.text, it.q]), [["text", "42", "1"], ["text", "9", "3"], ["underline", "12", undefined]]);
  assert.deepEqual([again[0].y, again[0].near], [208, undefined]);
  assert.equal(keepAnswers([{ type: "underline", text: "42" }], page, {})[0].type, "underline", "another run's answer is not this one's");
});
