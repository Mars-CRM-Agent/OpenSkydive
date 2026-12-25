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
