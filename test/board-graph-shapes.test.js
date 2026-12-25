// Function graphs as Mars-Live wrote them on the Mac (board-axes.js flatItems, axesFirst, graphNotes; m33, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardItems } from "../src/point/board-mark.js";
import { graphNotes } from "../src/point/board-axes.js";

const curve = [-2, -1, 0, 1, 2].map((x) => [x, x * x]);
const draw = async (items) => {
  const events = [];
  const r = await boardItems({ items }, (e) => events.push(e), { look: null });
  return { r, board: events.find((e) => e.type === "mark")?.board };
};

test("a curve nested as {polyline: {points}} after its axes item is drawn on those axes", async () => {
  const { r, board } = await draw([
    { type: "polyline", on: "axes", polyline: { points: curve } },
    { type: "text", on: "axes", text: { x: 2, y: 4.5, text: "y = x^2" } },
    { type: "axes", axes: { x: 640, y: 500, unit: 40 } },
  ]);
  assert.doesNotMatch(r, /points needs/);
  const c = board.paths.find((p) => p.pts.length === 5);
  assert.ok(c, "the curve is drawn");
  assert.deepEqual(c.pts[2], [640, 500], "(0, 0) on the origin");
});

test("axes as two crossing lines with a pixel curve and no formula are sent back to be drawn as axes", () => {
  const items = [{ type: "line", from: [40, 240], to: [280, 240] }, { type: "line", from: [160, 340], to: [160, 140] },
    { type: "polyline", points: Array.from({ length: 9 }, (_, i) => [120 + i * 10, 150 + (i - 4) ** 2 * 8]) }];
  assert.match(graphNotes(items)[0], /one axes item/);
});

test("a square's sides meeting at a corner are not axes", () => {
  const items = [{ type: "line", from: [100, 100], to: [200, 100] }, { type: "line", from: [100, 100], to: [100, 200] },
    { type: "polyline", points: Array.from({ length: 9 }, (_, i) => [300 + i * 5, 300 + i * 3]) }];
  assert.deepEqual(graphNotes(items), []);
});

test("axes and a curve with no formula ask for the formula", () => {
  assert.match(graphNotes([{ type: "axes", x: 1, y: 1 }, { type: "polyline", on: "axes", points: curve }])[0], /no formula/);
  assert.deepEqual(graphNotes([{ type: "axes", x: 1, y: 1 }, { type: "polyline", on: "axes", points: curve }, { type: "text", on: "axes", x: 2, y: 4, text: "y = x^2" }]), []);
});
