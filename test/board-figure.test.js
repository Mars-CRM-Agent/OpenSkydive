// Figures on the screen board keep their shape and their labels stay clear (figure.js, labels.js), and the figure
// check (figure-check.js) names what does not: the hexagon squashed on a 1280 x 720 Windows look, the arc that missed
// H, "(1, 2)" on its line and axes run into the working (review of 2026-12-23).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/point/board.js";
import { uniformFigures, figuresOf } from "../src/point/figure.js";
import { clearFigures, clearLabels, clashes } from "../src/point/labels.js";
import { checkFigures } from "../src/point/figure-check.js";

// The norm grid of a 1280 x 720 picture shown 1:1: one item unit is 1.28 px across and 0.72 px down.
const wide = { s: 1, ox: 0, oy: 0, nx: 1.28, ny: 0.72, dpi: 1 };
const flat = { s: 1, ox: 0, oy: 0, nx: 1, ny: 1, dpi: 1 };
// The planner's items of the Windows geometry take: a regular hexagon ABCDEF, the square ABGH below AB, the arc
// FH about A and the 150° angle.
const geometry = [
  { type: "polygon", points: [[145, 109], [215, 109], [250, 170], [215, 231], [145, 231], [110, 170]] },
  { type: "polygon", points: [[145, 231], [215, 231], [215, 301], [145, 301]] },
  { type: "arc", x: 215, y: 231, from: [250, 170], to: [215, 301] },
  { type: "angle", x: 215, y: 231, from: [250, 170], to: [215, 301], label: "150°" },
  { type: "point", x: 215, y: 231, label: "A" },
  { type: "point", x: 145, y: 231, label: "B" },
  { type: "text", x: 25, y: 355, text: "解：(1) ∵ 正六边形 ABCDEF\n∴ ∠BAF = 120°" },
];
const sides = (pts) => pts.slice(0, -1).map((p, k) => Math.hypot(pts[k + 1][0] - p[0], pts[k + 1][1] - p[1]));

test("a figure is one group: its shapes, the points on them and their labels, not the working beside it", () => {
  const [f] = figuresOf(geometry);
  assert.deepEqual([...f.items].sort(), [0, 1, 2, 3, 4, 5]);
});

test("on a wide grid the figure is drawn to scale: equal hexagon sides, a square square, the arc through F and H", () => {
  const bad = buildBoard(geometry, wide).paths;
  assert.ok(Math.max(...sides(bad[0].pts)) / Math.min(...sides(bad[0].pts)) > 1.3, "the old mapping squashes it");
  const { items } = uniformFigures(geometry, wide);
  const { paths } = buildBoard(items, wide);
  const hex = sides(paths[0].pts), sq = sides(paths[1].pts);
  assert.ok(Math.max(...hex) / Math.min(...hex) < 1.02, `hexagon sides ${hex}`);
  assert.ok(Math.max(...sq) / Math.min(...sq) < 1.02, `square sides ${sq}`);
  const arc = paths.find((p) => p.item === 2).pts, F = paths[0].pts[2], H = paths[1].pts[2];
  assert.ok(Math.hypot(arc[0][0] - F[0], arc[0][1] - F[1]) < 1.5 && Math.hypot(arc.at(-1)[0] - H[0], arc.at(-1)[1] - H[1]) < 1.5);
  // Shrunk as a whole into the room it was given (never stretched), and the working is left where it was.
  assert.equal(items[6], geometry[6]);
  assert.deepEqual(uniformFigures(geometry, flat).items, geometry);
});

test("an arc by points passes through both even when they are not the same distance from its centre", () => {
  const { paths } = buildBoard([{ type: "arc", x: 100, y: 100, from: [160, 100], to: [100, 166] }], flat);
  const p = paths[0].pts;
  assert.deepEqual(p[0], [160, 100]);
  assert.deepEqual(p.at(-1), [100, 166]);
});

test("the figure check names the squashed figure, the missed arc end and labels on lines; the fixed board passes", () => {
  const old = buildBoard(geometry, wide);
  // The arc as the old code drew it: radius AF all the way round, so it stops short of H.
  const A = old.paths[0].pts[3], F = old.paths[0].pts[2], H = old.paths[1].pts[2], r = Math.hypot(F[0] - A[0], F[1] - A[1]);
  const end = Math.atan2(H[1] - A[1], H[0] - A[0]);
  old.paths.find((p) => p.item === 2).pts.splice(-1, 1, [A[0] + r * Math.cos(end), A[1] + r * Math.sin(end)]);
  const before = checkFigures(geometry, old);
  assert.ok(before.some((p) => p.rule === "shape"));
  assert.ok(before.some((p) => p.rule === "arc"));
  assert.ok(before.some((p) => p.rule === "clear" && /"A"|"150°"/.test(p.detail)));
  const { items } = uniformFigures(geometry, wide);
  const board = buildBoard(items, wide);
  clearLabels(board.paths, board.texts, { only: (t) => t.label === true });
  assert.deepEqual(checkFigures(geometry, board).filter((p) => p.rule !== "clear"), []);
});

// A function graph: axes, the line y = x + 1 and the open point (1, 2), with the working written just above.
const graph = [
  { type: "text", x: 20, y: 20, text: "所以图像是直线 y = x + 1\n去掉点 (1, 2)" },
  { type: "axes", x: 120, y: 200, unit: 35, xmin: -3, xmax: 3, ymin: -3, ymax: 4, xticks: [1], yticks: [1] },
  { type: "line", on: "axes", from: [-3, -2], to: [2.5, 3.5] },
  { type: "point", on: "axes", x: 1, y: 2, open: true, label: "(1, 2)" },
];

test("a point's label leaves the line through it and stays by its point", () => {
  const { paths, texts } = buildBoard(graph, flat);
  const label = texts.find((t) => t.lines[0] === "(1, 2)");
  assert.ok(clashes(label, paths, texts).paths.length > 0, "drawn up and right, the label sits on the line");
  assert.deepEqual(clearLabels(paths, texts, { only: (t) => t.label === true, axes: new Set([1]) }).includes(3), true);
  assert.equal(clashes(label, paths, texts, { axes: new Set([1]) }).paths.length, 0);
  const dot = paths.find((p) => p.item === 3).pts[0];
  assert.ok(Math.hypot(label.x - dot[0], label.y - dot[1]) < 80);
});

test("axes that run into the working move off it, whole, within the window", () => {
  const { paths, texts } = buildBoard(graph, flat);
  const area = { x0: 0, y0: 0, x1: 600, y1: 600 };
  const moved = clearFigures(paths, texts, [new Set([1, 2, 3])], { area });
  assert.deepEqual(moved.sort(), [1, 2, 3]);
  const work = texts.find((t) => t.item === 0), top = Math.min(...paths.flatMap((p) => p.pts.map((q) => q[1])));
  assert.ok(top > work.y + 2 * work.size * 1.3, `axes top ${top}`);
  assert.deepEqual(checkFigures(graph, { paths, texts }).filter((p) => /run into/.test(p.detail)), []);
});

test("with no room to move, the figure shrinks as a whole rather than staying on the working", () => {
  const { paths, texts } = buildBoard(graph, flat);
  const span = (ps) => Math.max(...ps.flatMap((p) => p.pts.map((q) => q[0]))) - Math.min(...ps.flatMap((p) => p.pts.map((q) => q[0])));
  const w0 = span(paths.filter((p) => p.item === 1));
  clearFigures(paths, texts, [new Set([1, 2, 3])], { area: { x0: 0, y0: 0, x1: 260, y1: 310 } });
  const w1 = span(paths.filter((p) => p.item === 1));
  assert.ok(w1 < w0 && w1 >= w0 * 0.6 - 1, `${w0} -> ${w1}`);
});

test("an angle's label kept off a stroke stays on its angle's side, not across the vertex", () => {
  // The angle mark at A opens to the right; a filled band covers the spot the label was put on. The nearest free spot
  // is on the far side of A (inside the polygon there); the label has to go a little further out on the right.
  const mark = { item: 1, pts: [[104, 92], [110, 100], [104, 108]], width: 2 };
  const band = { item: 2, pts: [[112, 0], [175, 0], [175, 200], [112, 200]], fill: "#fff", width: 2 };
  const label = { x: 118, y: 90, lines: ["150°"], size: 20, item: 1, label: true };
  clearLabels([mark, band], [label], { only: (t) => t.label === true });
  assert.equal(clashes(label, [mark, band], []).paths.length, 0);
  assert.ok(label.x > 175, `the label went to x ${label.x}`);
});

test("a hexagon drawn as a polyline is a figure: kept to scale, its letters labels, its shape checked", () => {
  // As the planner sent it on the Mac (2026-12-24): the hexagon and the square as polylines, an arc and an angle at A.
  const items = [
    { type: "polyline", points: [[162, 258], [218, 258], [245, 210], [218, 162], [162, 162], [135, 210], [162, 258]] },
    { type: "polyline", points: [[162, 258], [162, 314], [218, 314], [218, 258]] },
    { type: "arc", x: 218, y: 258, from: [245, 210], to: [218, 314] },
    { type: "text", x: 154, y: 142, text: "D", size: 15 },
  ];
  assert.deepEqual([...figuresOf(items)[0].items].sort(), [0, 1, 2, 3]);
  const squashed = buildBoard(items, wide);
  assert.ok(checkFigures(items, squashed).some((p) => p.rule === "shape"));
  const board = buildBoard(uniformFigures(items, wide).items, wide);
  const hex = board.paths.find((p) => p.item === 0).pts, side = (k) => Math.hypot(hex[k + 1][0] - hex[k][0], hex[k + 1][1] - hex[k][1]);
  assert.ok(Math.abs(side(0) / side(1) - 1) < 0.03, `sides ${side(0)} and ${side(1)}`);
});

test("a hexagon the planner already drew in screen proportions is kept, not stretched the other way", () => {
  // Mac 2026-12-24: the planner's square was 60 across and 96 down, square only once the grid's stretch applies.
  const ax = wide.nx, ay = wide.ny, h = 60 * ax / ay;
  const items = [
    { type: "polyline", points: [[150, 280], [210, 280], [240, 280 - h * Math.sqrt(3) / 2], [210, 280 - h * Math.sqrt(3)], [150, 280 - h * Math.sqrt(3)], [120, 280 - h * Math.sqrt(3) / 2], [150, 280]] },
    { type: "polyline", points: [[150, 280], [150, 280 + h], [210, 280 + h], [210, 280]] },
  ];
  const board = buildBoard(uniformFigures(items, wide).items, wide);
  const L = board.paths.find((p) => p.item === 1).pts.slice(1).map((q, k, a) => Math.hypot(q[0] - (k ? a[k - 1] : board.paths.find((p) => p.item === 1).pts[0])[0], q[1] - (k ? a[k - 1] : board.paths.find((p) => p.item === 1).pts[0])[1]));
  assert.ok(Math.max(...L) / Math.min(...L) < 1.03, `square sides ${L}`);
  assert.deepEqual(checkFigures(items, board), []);
  // Rescaled anyway, as before, the check calls it stretched.
  const m = Math.min(ax, ay), stretched = buildBoard(items.map((it) => ({ ...it, points: it.points.map(([x, y]) => [x * m / ax, y * m / ay]) })), wide);
  assert.ok(checkFigures(items, stretched).some((p) => p.rule === "shape"));
});
