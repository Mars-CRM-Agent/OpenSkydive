// A graph or a sketch drawn by place stays whole, its named points keep their names, and a choice's letter goes between
// the brackets (figure.js, tidy-items.js, arrow-tail.js, snap-bracket.js). Two lessons drawn on a page, six takes, none
// right (macOS, 2026-12-26). The items here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/point/board.js";
import { figuresOf, uniformFigures } from "../src/point/figure.js";
import { tailsOffNotes } from "../src/point/arrow-tail.js";
import { bracketSpot } from "../src/point/snap-bracket.js";
import { tidyItems } from "../src/point/tidy-items.js";

const wide = { s: 1, ox: 0, oy: 0, nx: 1.6, ny: 1, dpi: 1 };
const graph = [
  { type: "arrow", from: [500, 600], to: [900, 600] }, { type: "arrow", from: [500, 600], to: [500, 300] },
  { type: "polyline", points: [[500, 350], [560, 350], [800, 600]] }, { type: "line", from: [560, 350], to: [560, 600], dashed: true },
  { type: "text", x: 470, y: 340, text: "12" },
];

test("a graph drawn by place keeps its line on its axes", () => {
  assert.deepEqual([...figuresOf(graph)[0].items].sort(), [0, 1, 2, 3, 4], "one figure, its axes included");
  assert.deepEqual(uniformFigures(graph, wide).items, graph);
  const axes = [{ type: "axes", x: 500, y: 600, xmin: 0, xmax: 6, ymin: 0, ymax: 6, unit: 40 }, ...graph.slice(2)];
  assert.deepEqual(uniformFigures(axes, wide).items, axes);
});

test("a stem with marks along it is one figure and its arrow is not cut back from the words beside it", () => {
  const items = [{ type: "arrow", from: [700, 200], to: [700, 600] }, ...[200, 300, 500].map((y, i) => ({ type: "point", x: 700, y, label: `t${i}` })), { type: "text", x: 560, y: 190, text: "the working of it, a long line" }];
  const [f] = figuresOf(items);
  assert.deepEqual([...f.items].sort(), [0, 1, 2, 3]);
  const draw = () => buildBoard(items, { ...wide, nx: 1 }), boxOf = () => ({ x: 560, y: 190, w: 200, h: 30 });
  const free = draw(); tailsOffNotes(free.paths, free.texts, items, boxOf, 1, f.items);
  assert.deepEqual(free.paths[0].pts, [[700, 200], [700, 600]]);
  assert.equal(figuresOf([{ type: "arrow", from: [100, 100], to: [300, 300] }, { type: "text", x: 90, y: 80, text: "see here" }]).length, 0, "an arrow alone is a mark");
});

test("a point keeps its words, given as text or as {point: [x, y]}", () => {
  const { items, problems } = tidyItems({ items: [{ type: "point", x: 10, y: 20, text: "t = 1 s" }, { type: "point", point: [30, 40], label: "P" }, { x: 5, y: 6, open: true }] });
  assert.deepEqual(problems, []);
  assert.deepEqual(items.map((it) => [it.type, it.x, it.y, it.label]), [["point", 10, 20, "t = 1 s"], ["point", 30, 40, "P"], ["point", 5, 6, undefined]]);
});

test("a choice's letter stands inside a wide pair of brackets, not in the gap before it", () => {
  // Print, a gap, "(", a wide gap, ")": the ink between the word and "(" reads as a pair of its own.
  const cell = 10, cols = 60, rows = 12, z = () => new Uint8Array(cols * rows), g = { cols, rows, cell, ink: z(), inkL: z(), inkR: z(), inkH: z(), inkY: new Float32Array(cols * rows), lum: new Float32Array(cols * rows).fill(255) };
  for (let r = 4; r < 8; r++) for (const c of [26, 27, 28, 32, 40]) { const i = r * cols + c; g.ink[i] = 1; g.inkL[i] = 3; g.inkR[i] = 7; g.inkH[i] = 10; g.inkY[i] = r * cell + 5; }
  const lines = [{ tokens: [["是", 260, 40, 40, 40], ["（）", 305, 40, 110, 40]] }], { ob, gb } = bracketSpot(lines, g, 290, 60, 160), at = gb ?? ob;
  assert.ok(at.x > 335 && at.x < 385, `x ${at.x}`);
});
