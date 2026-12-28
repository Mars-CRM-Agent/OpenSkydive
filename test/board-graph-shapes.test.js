// Function graphs as Mars-Live wrote them on the Mac (board-axes.js flatItems, axesFirst, graphNotes; m33, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardItems } from "../src/point/board-mark.js";
import { graphNotes, handGraph } from "../src/point/board-axes.js";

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
  assert.match(handGraph(items), /one graph item/);
});

test("a hand-drawn graph is not drawn at all, so no upside-down curve stays on screen (m35 v2-3)", async () => {
  const { r, board } = await draw([{ type: "line", from: [300, 500], to: [300, 100] }, { type: "line", from: [100, 300], to: [500, 300] },
    { type: "polyline", points: Array.from({ length: 19 }, (_, i) => [140 + i * 20, 556 - (i < 9 ? 66 - 6 * i : 6 * (i - 9)) * i]) },
    { x: 350, y: 120, size: 18, text: "y = x^2" }]);
  assert.match(r, /^error: nothing was drawn: .*one graph item/);
  assert.equal(board, undefined, "nothing reaches the screen");
});

test("a square's sides meeting at a corner are not axes", () => {
  const items = [{ type: "line", from: [100, 100], to: [200, 100] }, { type: "line", from: [100, 100], to: [100, 200] },
    { type: "polyline", points: Array.from({ length: 9 }, (_, i) => [300 + i * 5, 300 + i * 3]) }];
  assert.equal(handGraph(items), "");
  assert.deepEqual(graphNotes(items), []);
});

test("axes and a curve with no formula ask for the formula", () => {
  assert.match(graphNotes([{ type: "axes", x: 1, y: 1 }, { type: "polyline", on: "axes", points: curve }])[0], /no formula/);
  assert.deepEqual(graphNotes([{ type: "axes", x: 1, y: 1 }, { type: "polyline", on: "axes", points: curve }, { type: "text", on: "axes", x: 2, y: 4, text: "y = x^2" }]), []);
});

test("a curve named only by its key, {polyline: {}, points}, is drawn on its axes (Windows v33 v2-3)", async () => {
  const { r, board } = await draw([
    { axes: { x: 640, y: 520, unit: 40, xmin: -4, xmax: 4, ymin: -1, ymax: 8 } },
    { color: "blue", polyline: {}, points: curve, on: "axes" },
    { color: "blue", text: { x: 1.5, y: 2.25, text: "y = x^2" }, on: "axes" },
  ]);
  assert.doesNotMatch(r, /unknown type/);
  const c = board.paths.find((p) => p.pts.length === 5);
  assert.ok(c, "the curve is drawn");
  assert.deepEqual(c.pts[2], [640, 520], "(0, 0) on the origin");
});

test("axes and a formula with no curve ask for the curve (Mac m36)", () => {
  assert.match(graphNotes([{ type: "axes", x: 1, y: 1 }, { type: "text", on: "axes", x: 2, y: 4, text: "y = x^2" }])[0], /no curve/);
  assert.deepEqual(graphNotes([{ type: "axes", x: 1, y: 1 }, { type: "line", on: "axes", from: [-2, 1], to: [2, 1] }, { type: "text", on: "axes", x: 2, y: 1.5, text: "y = 1" }]), []);
});
