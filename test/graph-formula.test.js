// Function graphs drawn from their formula (src/point/formula.js, graph-formula.js). A planner worked a sine's points
// out by itself and drew it upside down, shifted or with a kink under y = sin(x), and the run said it was drawn
// (macOS voice, v0.1.64, 2026-12-28; offline Mars-Live: 2 of 5 sines and 2 of 5 cosines off by 19-50 % of the range).
import { test } from "node:test";
import assert from "node:assert/strict";
import { handGraph } from "../src/point/board-axes.js";
import { drawChart } from "../src/point/chart.js";
import { dataItem } from "../src/point/data-items.js";
import { curveOf, formulaOf, parseFormula } from "../src/point/formula.js";
import { curveItems } from "../src/point/graph-formula.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { encodePng } from "../src/executor/native/png.js";

const near = (a, b, d = 1e-6) => Math.abs(a - b) <= d;
const range = (lo, hi, n = 33) => Array.from({ length: n }, (_, k) => lo + ((hi - lo) * k) / (n - 1));
const pts = (f, lo, hi, n) => range(lo, hi, n).map((x) => [x, Math.round(f(x) * 100) / 100]);
const follows = (line, f, d = 0.011) => line.points.every(([x, y]) => near(y, f(x), d));

test("formulas in plain text and LaTeX are read, other words are not", () => {
  const at = (t, x) => parseFormula(t)?.(x);
  for (const [t, x, v] of [["y = \\sin(x)", 1, Math.sin(1)], ["y = sin x", 1, Math.sin(1)], ["y = \\cos x", 2, Math.cos(2)], ["y = x³", 2, 8], ["y = x^{3}", -2, -8],
    ["y = \\log_2(x)", 8, 3], ["y = \\log_{e}(x)", Math.E, 1], ["y = \\ln(x)", 1, 0], ["y=lg x", 100, 2], ["y = 2\\sin(x) + 1", 0, 1], ["y = \\frac{1}{2}x^2", 2, 2],
    ["y = |x|", -3, 3], ["y=e^x", 0, 1], ["y = \\sqrt{x}", 9, 3], ["y = \\sin^2 x", Math.PI / 2, 1], ["f(x) = 2x(x-1)", 2, 4], ["y = −x + 1", 3, -2]])
    assert.ok(near(at(t, x), v, 1e-9), `${t} at ${x}`);
  for (const t of ["y(sin x)", "v = 2t", "正弦函数", "y = sin(x) = cos(x)", "y = max(x)", ""]) assert.equal(parseFormula(t), null, t);
  assert.equal(formulaOf("", "画一个正弦函数。"), "sin(x)");
  assert.equal(formulaOf("", "画 y = cos x。"), "y = cos x");
  assert.equal(formulaOf("y = x^2", "画一个正弦函数"), "y = x^2", "the label comes first");
});

test("a sine the planner drew upside down under y = sin(x) is drawn from its formula", () => {
  const { item } = dataItem({ type: "graph", xname: "x", yname: "y", lines: [{ points: pts((x) => -Math.sin(x), -Math.PI, Math.PI), label: "y = \\sin(x)" }] });
  assert.equal(item.lines.length, 1);
  assert.ok(follows(item.lines[0], Math.sin, 1e-5), "the points are the sine's");
  assert.deepEqual([item.lines[0].label, item.lines[0].formula, item.lines[0].redrawn > 1], ["y = \\sin(x)", "y = \\sin(x)", true]);
  assert.ok(near(item.lines[0].points[0][0], -Math.PI, 1e-5) && near(item.lines[0].points.at(-1)[0], Math.PI, 1e-5), "over the planner's own x range");
});

test("a sine named only in the request gets its formula as the label; a sparse one is drawn smooth", () => {
  const { item } = dataItem({ type: "graph", yname: "y(sin x)", lines: [{ points: pts(Math.sin, -6.28, 6.28, 9) }] }, 0, { said: "画一个正弦函数。" });
  assert.equal(item.lines[0].label, "y = sin x");
  assert.ok(item.lines[0].points.length > 100 && follows(item.lines[0], Math.sin, 1e-5));
});

test("points that already follow the formula stay: a straight line keeps its two ends, a dense curve its own points", () => {
  const line = dataItem({ type: "graph", lines: [{ points: [[0, -4], [2, 0]], label: "y = 2x - 4" }] }).item.lines[0];
  assert.deepEqual(line.points, [[0, -4], [2, 0]]);
  const own = pts((x) => x ** 2, -3, 3, 31), dense = dataItem({ type: "graph", lines: [{ points: own, label: "y = x^2" }] }).item.lines[0];
  assert.deepEqual([dense.points, dense.formula, dense.redrawn], [own, "y = x^2", undefined]);
});

test("a graph of measured quantities keeps its values, and a formula the program cannot read keeps the planner's points", () => {
  const vt = dataItem({ type: "graph", xname: "t", xunit: "s", yname: "v", yunit: "m/s", lines: [{ points: [[0, 0], [1, 3], [2, 3]], label: "v = 2t" }] }).item.lines[0];
  assert.deepEqual(vt.points, [[0, 0], [1, 3], [2, 3]]);
  const odd = dataItem({ type: "graph", lines: [{ points: [[0, 0], [1, 5], [2, 1]], label: "y = Γ(x)" }] }).item.lines[0];
  assert.deepEqual(odd.points, [[0, 0], [1, 5], [2, 1]]);
});

test("tan x breaks at its asymptotes into runs that stay on the graph", () => {
  const c = curveOf([[-3, 0], [3, 0]], "y = \\tan x");
  assert.equal(c.runs.length, 3);
  for (const r of c.runs) assert.ok(r.every(([x, y]) => near(y, Math.tan(x), 1e-5) && Math.abs(y) < 60));
  const { item } = dataItem({ type: "graph", lines: [{ points: [[-3, 0.1], [0, 0], [3, -0.1]], label: "y = tan x" }] });
  assert.deepEqual(item.lines.map((l) => !!l.label), [true, false, false], "the label once");
});

test("log x is read as ln or lg, whichever the planner's own points meant", () => {
  assert.equal(curveOf(pts(Math.log10, 0.5, 10, 12), "y = \\log(x)").formula, "lg(x)");
  assert.equal(curveOf(pts(Math.log, 0.5, 10, 12), "y = \\log(x)").formula, "y = \\log(x)");
});

test("a bare polyline with a formula is that function's graph; without one it stays a line", () => {
  const cube = pts((x) => x ** 3, -2, 2, 21), [g] = curveItems([{ type: "polyline", points: cube, label: "y=x^3" }]);
  assert.deepEqual([g.type, g.lines[0].label, g.lines[0].points], ["graph", "y=x^3", cube]);
  assert.equal(curveItems([{ points: cube }], "画 y = x³。")[0].type, "graph", "the formula from the request");
  const pixels = [{ type: "polyline", points: [[100, 400], [150, 380], [200, 300], [250, 250], [300, 240]], label: "y = x^2" }];
  const drawn = curveItems(pixels)[0];
  assert.deepEqual([drawn.type, drawn.lines[0].points[0][0], drawn.lines[0].points.at(-1)[0]], ["graph", -3, 3], "screen places with a formula: drawn from it over -3..3");
  assert.equal(curveItems([{ ...pixels[0], label: undefined }])[0].type, "polyline", "with no formula anywhere it stays a line");
});

test("axes drawn as an L with a pixel curve are refused when they are named x and y or a function was asked for", () => {
  const curve = { type: "polyline", points: range(40, 740, 20).map((x) => [x, 300 + 40 * Math.log(x / 40)]) }, L = [{ type: "line", from: [40, 150], to: [40, 800] }, { type: "line", from: [10, 750], to: [800, 750] }];
  assert.match(handGraph([...L, curve, { text: "y", x: 35, y: 130 }, { text: "x", x: 810, y: 745 }]), /one graph item/);
  assert.match(handGraph([...L, curve], "画一个正弦函数"), /one graph item/);
  const small = [{ type: "line", from: [40, 550], to: [40, 750] }, { type: "line", from: [10, 750], to: [210, 750] }];
  assert.equal(handGraph([...small, curve]), "", "a short corner and a stroke alone may be anything");
});

test("a drawn curve is checked against its formula: one off it is reported", () => {
  const g = dataItem({ type: "graph", lines: [{ points: pts(Math.sin, -3, 3), label: "y = sin x" }] }).item;
  assert.equal(drawChart(g, { x: 0, y: 0, w: 500, h: 360 }).miss, undefined);
  const off = { ...g, lines: [{ ...g.lines[0], points: pts((x) => -Math.sin(x), -3, 3) }] };
  assert.match(drawChart(off, { x: 0, y: 0, w: 500, h: 360 }).miss[0], /does not follow y = sin x/);
});

const W = 1600, H = 1000;
const draw = async (items, said) => {
  const png = encodePng({ width: W, height: H, data: Buffer.alloc(W * H * 4, 255) }), take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [], png });
  const events = [], { look } = await readLook({ take, ocr: async () => [], norm: "live" }); look.words();
  const state = { refused: 0, fixes: 0, said }, r = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state });
  return { said: r.text ?? r, board: events.findLast((e) => e.board)?.board, state };
};

test("on the screen: a sine given upside down is drawn the right way up and called done", async () => {
  const { said, board, state } = await draw([{ graph: { xname: "x", yname: "y", lines: [{ points: pts((x) => -Math.sin(x), -Math.PI, Math.PI), label: "y = \\sin(x)" }] } }], "画一个正弦函数。");
  assert.ok(board, String(said));
  const curve = board.paths.filter((p) => !p.closed).sort((a, b) => b.pts.length - a.pts.length)[0].pts, mid = curve.findIndex((p) => p === curve.reduce((m, q) => (q[1] < m[1] ? q : m)));
  assert.ok(curve[mid][0] > (curve[0][0] + curve.at(-1)[0]) / 2, "the top of the sine is right of the origin, at x = π/2");
  assert.doesNotMatch(JSON.stringify(state.last?.left ?? []), /still not right/);
});

// Live Mars-Live answers on macOS (2026-12-28) that the first version drew wrong.
test("a graph whose points are screen places is drawn from its formula over the function's usual range", async () => {
  const places = range(438, 707, 43).map((x) => [x, Math.round(800 - 80 * Math.cos((x - 572) / 40))]);
  const line = dataItem({ type: "graph", label: "y = \\cos x", xunit: 87, lines: [{ points: places }] }).item.lines[0];
  assert.ok(near(line.points[0][0], -2 * Math.PI, 1e-5) && near(line.points.at(-1)[0], 2 * Math.PI, 1e-5), "over −2π..2π, not 438..707");
  assert.ok(follows(line, Math.cos, 1e-5));
});

test("a curve of screen places named only by the call's own label is that function's graph", () => {
  const curve = { type: "polyline", points: range(13, 2195, 41).map((x) => [x, Math.round(831 - 100 * Math.log2(x / 13))]) };
  const [g] = curveItems([curve], "画一个对数函数。", "y = \\log_2 x");
  assert.equal(g.type, "graph");
  assert.ok(g.lines[0].points.every(([x, y]) => x >= 0.1 && near(y, Math.log2(x), 1e-5)));
});

test("axes drawn by hand beside a graph item are left out; other lines stay", () => {
  const graph = { type: "graph", graph: { lines: [{ points: pts(Math.cos, -3, 3), label: "y = cos x" }] } };
  const axes = [{ type: "underline", from: [16, 745], to: [1000, 745] }, { type: "underline", from: [510, 490], to: [510, 1000] }], short = { type: "line", from: [100, 100], to: [150, 100] };
  assert.deepEqual(curveItems([...axes, graph, short], "画 y = cos x"), [graph, short]);
});

test("a function asked for and only a curve of screen places is sent back for a graph item", () => {
  const curve = { type: "polyline", points: range(40, 740, 20).map((x) => [x, Math.round(300 + 40 * Math.log(x / 40))]) };
  assert.match(handGraph([curve], "画一个对数函数。"), /one graph item/);
  assert.equal(handGraph([curve], "沿着这条路画一条线"), "");
});

test("the call's own label is not written beside a graph: it was the reply", async () => {
  const { tidyItems } = await import("../src/point/tidy-items.js");
  const graph = { type: "graph", xname: "x", yname: "y", label: "y = \\log_2(x)", points: pts(Math.log2, 0.5, 8, 16) };
  const out = tidyItems({ items: [graph], label: "对数函数图像已画出。" }, { said: "画一个对数函数。" }).items;
  assert.ok(!out.some((it) => it.type === "text" && /已画出/.test(it.text)), JSON.stringify(out.map((it) => it.type)));
});

test("on the screen: a curve of screen places beside its formula as text is drawn as that function's graph", async () => {
  const curve = { type: "polyline", points: range(428, 980, 11).map((x) => [x, Math.round(515 - 60 * Math.log2(x / 428))]) };
  const { said, board } = await draw([curve, { x: 980, y: 423, text: "y = \\log_2 x", size: 24 }], "画一个对数函数。");
  assert.ok(board, String(said));
  const ticks = board.texts.map((t) => t.lines.join(" "));
  assert.ok(ticks.includes("2") && ticks.includes("O"), `drawn with its axes and numbers: ${ticks.join(" | ")}`);
});

test("a free text that is the graph's own formula is its label, once, and never 'y = y ='", () => {
  const graph = { type: "graph", graph: { lines: [{ points: pts(Math.sin, -3, 3) }] } }, note = { type: "text", text: "y = sin(x)", x: 10, y: 300 };
  const out = curveItems([graph, note], "画一个正弦函数。");
  assert.deepEqual([out.length, out[0].graph.lines[0].label], [1, "y = sin(x)"]);
  const labelled = { type: "graph", graph: { lines: [{ points: pts(Math.cos, -3, 3), label: "y = \\cos x" }] } };
  assert.equal(curveItems([labelled, { type: "text", text: "y = cos x" }, { type: "text", text: "余弦函数的图像" }], "画 y = cos x").length, 2, "the same formula again goes, other words stay");
  const curve = { type: "polyline", points: range(428, 980, 11).map((x) => [x, Math.round(515 - 60 * Math.log2(x / 428))]) };
  const made = curveItems([curve, { type: "text", text: "y = \\log_2 x", x: 980, y: 423 }], "画一个对数函数。");
  assert.deepEqual([made.length, made[0].lines[0].label], [1, "y = \\log_2 x"]);
});

test("the only free formula becomes an unlabelled graph's label when the graph's points follow it", () => {
  const graph = { type: "graph", graph: { lines: [{ points: pts(Math.cos, -3.14, 3.1, 25) }] } };
  const out = curveItems([graph, { type: "text", text: "y = \\cos x", size: 16 }], "画 y 等于告诉 x。");
  assert.deepEqual([out.length, out[0].graph.lines[0].label], [1, "y = \\cos x"]);
  assert.equal(curveItems([graph, { type: "text", text: "y = x^2" }], "画个图").length, 2, "a formula the points do not follow stays apart");
});

test("hand axes given as two-point lines beside a curve of screen places are left out once it is a graph", () => {
  const curve = { type: "polyline", points: range(461, 731, 23).map((x) => [x, Math.round(532 - 80 * Math.sin((x - 596) / 21.5))]) };
  const out = curveItems([curve, { type: "line", points: [[438, 532], [754, 532]] }, { type: "line", points: [[596, 637], [596, 427]] }, { type: "text", x: 700, y: 450, text: "y = \\sin(x)" }], "画一个正弦函数。");
  assert.deepEqual([out.length, out[0].type, out[0].lines[0].label], [1, "graph", "y = \\sin(x)"]);
});

test("two long strokes meeting at a corner with a curve of screen places are a hand-drawn graph, named or not", () => {
  const items = [{ type: "line", from: [100, 800], to: [900, 800] }, { type: "line", from: [200, 900], to: [200, 100] }, { type: "polyline", points: range(200, 650, 46).map((x) => [x, Math.round(800 - 200 * Math.log((x - 190) / 10))]) }];
  assert.match(handGraph(items, "画 y 等于告诉 x。"), /one graph item/);
});
