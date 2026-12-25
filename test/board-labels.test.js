// Point and axis labels on the screen board (src/point/labels.js, board.js) and maths in the answer text
// (mathtext.js inlineMath), from the founder's review of the Mac function-graph takes (2026-12-24).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/point/board.js";
import { away, clashes, clearLabels, dotsOf, inkBox } from "../src/point/labels.js";
import { checkFigures } from "../src/point/figure-check.js";
import { inlineMath } from "../src/point/mathtext.js";

const flat = { s: 1, ox: 0, oy: 0, nx: 1, ny: 1, dpi: 1 };
// The Mac take: its look picture smaller than the screen, so letters grew 1.47 times while gaps in points did not.
const mac = { ...flat, s: 1.47 };
// The planner's items of that take: axes near the screen's left edge, the line y = x + 1 with a gap at (1, 2), and
// three labelled points, (-1, 0) close to the edge.
const graph = [
  { type: "axes", x: 140, y: 290, unit: 46, xmin: -3, xmax: 3, ymin: -2, ymax: 4, xticks: 1, yticks: 1 },
  { type: "line", on: "axes", from: [-2.5, -1.5], to: [0.88, 1.88] },
  { type: "line", on: "axes", from: [1.12, 2.12], to: [2.5, 3.5] },
  { type: "point", on: "axes", x: 1, y: 2, open: true, label: "(1, 2)" },
  { type: "point", on: "axes", x: 0, y: 1, label: "(0, 1)" },
  { type: "point", on: "axes", x: -1, y: 0, label: "(-1, 0)" },
];
const area = { x0: 0, y0: 0, x1: 1280, y1: 800 };
const laid = () => { const b = buildBoard(graph, flat); clearLabels(b.paths, b.texts, { area, axes: new Set([0]), only: (t) => t.label === true }); return b; };

test("each point's label ends nearest its own point, close to it, even by the screen's edge", () => {
  const { paths, texts } = laid(), dots = dotsOf(paths);
  for (const t of texts.filter((x) => dots.has(x.item))) {
    const b = inkBox(t), mine = away(b, dots.get(t.item));
    for (const [i, d] of dots) if (i !== t.item) assert.ok(away(b, d) > mine + t.size * 0.5, `${t.lines[0]} as near item ${i}`);
    assert.ok(mine <= t.size * 2, `${t.lines[0]} is ${mine} px from its point`);
    assert.equal(clashes(t, paths, texts).paths.length, 0, `${t.lines[0]} touches a stroke`);
  }
  assert.deepEqual(checkFigures(graph, { paths, texts }), []);
});

test("the axes' O and tick numbers keep clear of both axes", () => {
  const { paths, texts } = buildBoard(graph, mac);
  const axes = paths.filter((p) => p.item === 0 && !p.fill && p.pts.length === 2 && Math.hypot(p.pts[1][0] - p.pts[0][0], p.pts[1][1] - p.pts[0][1]) > 100);
  for (const t of texts.filter((x) => x.item === 0)) {
    const r = inkBox(t);
    assert.ok(!axes.some((p) => clashes({ ...t }, [p], []).paths.length), `"${t.lines[0]}" at ${JSON.stringify(r)} touches an axis`);
  }
});

test("the figure check names a point's label drawn nearer another point", () => {
  const { paths, texts } = buildBoard(graph, flat);
  const t = texts.find((x) => x.lines[0] === "(1, 2)"), dot = dotsOf(paths).get(4);
  t.x = dot[0] + 8; t.y = dot[1] + 6; // right below (0, 1), as the founder saw it
  assert.ok(checkFigures(graph, { paths, texts }).some((p) => p.rule === "near" && p.item === 4));
});

test("maths written between dollar signs in an answer shows as plain text, money does not change", () => {
  assert.equal(inlineMath("画出了函数图像（含空心点 $(1, 2)$）"), "画出了函数图像（含空心点 (1, 2)）");
  assert.equal(inlineMath("所以 $x \\neq 1$，\\(y = x + 1\\)"), "所以 x ≠ 1，y = x + 1");
  assert.equal(inlineMath("It costs $5 and $10 today."), "It costs $5 and $10 today.");
  assert.equal(inlineMath("price $ 3 and $4"), "price $ 3 and $4");
  assert.equal(inlineMath(""), "");
});
