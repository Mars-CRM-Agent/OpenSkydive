// A text item written as {text: {x, y, text}} is drawn like a flat one (board-mark.js boardItems; Mac, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardItems } from "../src/point/board-mark.js";

test("a nested text item is flattened, not refused", async () => {
  const events = [];
  const r = await boardItems({ items: [{ text: { x: 400, y: 200, text: "x = \\frac{-b}{2a}" } }] }, (e) => events.push(e), { look: null });
  assert.match(r, /^ok: 1 text block/);
  assert.equal(events.find((e) => e.type === "mark")?.board.texts[0].lines[0], "x = (-b)/2a");
});

test("a curve on axes ends where it leaves the axes", async () => {
  const events = [];
  const pts = [-3, -2, -1, 0, 1, 2, 3].map((x) => [x, x * x]);
  await boardItems({ items: [{ type: "axes", x: 500, y: 500, unit: 40, xmin: -4, xmax: 4, ymin: -1, ymax: 5 }, { type: "polyline", on: "axes", points: pts }] }, (e) => events.push(e), { look: null });
  const board = events.find((e) => e.type === "mark").board;
  const curve = board.paths.find((p) => p.item === 1);
  const axis = board.paths.filter((p) => p.item === 0).flatMap((p) => p.pts), top = Math.min(...axis.map((p) => p[1]));
  assert.equal(curve.pts.length, 7, "x = -2..2, and the two spots where it passes y = 5");
  assert.ok(curve.pts.every((p) => p[1] >= top - 0.2), "nothing above the axis");
  assert.ok(Math.abs(curve.pts[0][1] - top) < 0.2 && Math.abs(curve.pts.at(-1)[1] - top) < 0.2, "both ends reach its top");
});
