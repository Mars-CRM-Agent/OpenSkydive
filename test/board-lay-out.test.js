// Graphs, tracks and working given as data and placed by the program (src/point/lay-out.js, chart.js, track.js,
// data-items.js). The page is made up: a question on the left, an empty answer area on the right, a bar of our own at
// the foot. Hand-drawn figures ran into the toolbar, crossed the axis and stood on the words (macOS, 2026-12-26).
import { test } from "node:test";
import assert from "node:assert/strict";
import { textCorners } from "../src/point/board.js";
import { dataItem, graphFromAxes } from "../src/point/data-items.js";
import { drawnByHand, graphFromHand } from "../src/point/hand-drawn.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { divide, printSize } from "../src/point/lay-out.js";
import { choiceAnswers } from "../src/point/choice-answer.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { encodePng } from "../src/executor/native/png.js";

const W = 1600, H = 1000, HUD = { x: 1000, y: 860, width: 360, height: 100 };
const page = (rows, { x1 = 620 } = {}) => {
  const data = Buffer.alloc(W * H * 4, 255), lines = [];
  for (let n = 0; n < rows; n++) {
    const y = 140 + n * 50;
    for (let j = y; j < y + 26; j++) for (let x = 60; x < x1; x++) if ((x * 3 + j) % 11 < 5) data.fill(20, (j * W + x) * 4, (j * W + x) * 4 + 3);
    lines.push({ text: `a printed row number ${n}`, tokens: [[`a printed row number ${n}`, 60, y, x1 - 60, 26]] });
  }
  return { png: encodePng({ width: W, height: H, data }), lines };
};
const draw = async (items, { rows = 8, x1, state = { refused: 0, fixes: 0 }, windows = [{ owner: "OpenSkydive", ...HUD }] } = {}) => {
  const p = page(rows, { x1 }), take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows, png: p.png });
  const events = [], { look } = await readLook({ take, ocr: async () => p.lines, norm: "live" }); look.words();
  const r = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state });
  return { said: r.text ?? r, board: events.findLast((e) => e.board)?.board };
};
const box = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; };
const words = (b) => b.texts.map((t) => ({ t: t.lines.join(" "), ...box(textCorners(t)) }));
const meet = (a, b) => a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1;
const clean = (b, { left = 620 } = {}) => {
  const ws = words(b), all = [...ws, ...b.paths.map((p) => ({ t: "stroke", ...box(p.pts) }))];
  for (const a of all) assert.ok(a.x0 >= left && a.x1 <= W && a.y0 >= 60 && a.y1 <= H, `${a.t} is in the free area: ${JSON.stringify(a)}`);
  for (const a of all) assert.ok(!meet(a, { x0: HUD.x, y0: HUD.y, x1: HUD.x + HUD.width, y1: HUD.y + HUD.height }), `${a.t} is clear of our own bar`);
  ws.forEach((a, i) => ws.slice(i + 1).forEach((c) => assert.ok(!meet(a, c), `"${a.t}" and "${c.t}" are apart`)));
};

const WORK = { type: "text", x: 450, y: 200, size: 12, text: "First 10 min: 3 km\nRest: 5 min\nLast 15 min: 6 km\nMean speed: 9 / 0.5 = 18 km/h" };
const RIDE = { type: "graph", xname: "t", xunit: "min", yname: "s", yunit: "km", points: [[0, 0], [10, 3], [15, 3], [30, 9]] };

test("a graph of four points is drawn to one scale with its axes, numbers and guides", async () => {
  const { board, said } = await draw([WORK, RIDE]);
  assert.match(said, /^ok/);
  clean(board);
  const line = board.paths.find((p) => p.pts.length === 4 && !p.closed && !p.fill), [o, a, b, c] = line.pts;
  const near = (p, q) => assert.ok(Math.abs(p - q) < 1.5, `${p} is ${q}`);
  near((a[0] - o[0]) / (c[0] - o[0]), 10 / 30); assert.ok(Math.abs((a[0] - o[0]) / (c[0] - o[0]) - 10 / 30) < 0.01);
  assert.ok(Math.abs((o[1] - a[1]) / (o[1] - c[1]) - 3 / 9) < 0.01, "heights by value");
  near(a[1], b[1]);
  const texts = board.texts.map((t) => t.lines.join(" "));
  for (const v of ["10", "15", "30", "3", "9"]) assert.ok(texts.includes(v), `${v} stands on an axis: ${texts}`);
  assert.ok(texts.some((t) => /t.*min/.test(t)) && texts.some((t) => /s.*km/.test(t)), "both axes carry name and unit");
});

test("a line that ends at zero ends on the axis and starts on the other one", async () => {
  const { board } = await draw([{ type: "graph", xname: "t", xunit: "s", yname: "v", yunit: "m/s", points: [[0, 12], [2, 12], [8, 0]] }]);
  clean(board);
  const line = board.paths.find((p) => p.pts.length === 3 && !p.fill && !p.closed), flat = board.paths.filter((p) => p.pts.length === 2 && !p.dash);
  const xAxis = flat.find((p) => Math.abs(p.pts[0][1] - p.pts[1][1]) < 0.5 && Math.abs(p.pts[0][0] - p.pts[1][0]) > 150), yAxis = flat.find((p) => Math.abs(p.pts[0][0] - p.pts[1][0]) < 0.5 && Math.abs(p.pts[0][1] - p.pts[1][1]) > 100);
  assert.ok(Math.abs(line.pts[2][1] - xAxis.pts[0][1]) < 1, "the last point is on the time axis");
  assert.ok(Math.abs(line.pts[0][0] - yAxis.pts[0][0]) < 1, "the first point is on the speed axis");
});

test("a track's stops stand by value, each with its label", async () => {
  const stops = [{ at: 0, label: "start" }, { at: 4, label: "one" }, { at: 16, label: "two" }, { at: 36, label: "three" }];
  const { board } = await draw([WORK, { type: "track", dir: "down", unit: "m", stops, spans: [{ from: 16, to: 36, label: "20 m" }] }]);
  clean(board);
  const at = Object.fromEntries(stops.map((s) => { const t = words(board).find((q) => q.t.includes(s.label)); assert.ok(t, `${s.label} is written`); return [s.label, (t.y0 + t.y1) / 2]; }));
  assert.ok(Math.abs((at.two - at.start) / (at.three - at.start) - 16 / 36) < 0.06, JSON.stringify(at));
  assert.ok(words(board).some((q) => q.t.includes("20 m")), "the span has its label");
});

test("letters grow with the room, to the size of the page's own print", async () => {
  const { board } = await draw([WORK, RIDE]), size = board.texts.find((t) => t.lines.length === 4)?.size;
  assert.ok(size >= 18, `asked for 12, set in ${size}`);
});

test("on a page without room the drawing gets a plate under it", async () => {
  const { board, said } = await draw([RIDE], { rows: 17, x1: 1580 });
  assert.match(said, /^ok/);
  const plate = board.paths.find((p) => p.fill && p.pts.length >= 4 && box(p.pts).x1 - box(p.pts).x0 > 300);
  assert.ok(plate, "a plate lies under the graph");
  const b = box(plate.pts);
  for (const t of words(board)) assert.ok(t.x0 >= b.x0 && t.x1 <= b.x1 && t.y0 >= b.y0 && t.y1 <= b.y1, `${t.t} is on the plate`);
});

test("the spellings planners use for a graph and a track are read alike", () => {
  const want = [[0, 1], [2, 3]];
  for (const raw of [{ type: "chart", points: want }, { type: "graph", data: [{ x: 0, y: 1 }, { x: 2, y: 3 }] }, { type: "plot", lines: [{ points: want }] }]) assert.deepEqual(dataItem(raw, 0).item?.lines[0].points, want, JSON.stringify(raw));
  assert.equal(dataItem({ type: "timeline", stops: [{ at: 1, label: "a" }, { at: 2, label: "b" }] }, 0).item.type, "track");
  assert.ok(dataItem({ type: "graph" }, 0).problem, "a graph without points says so");
  assert.equal(dataItem({ type: "rect", x: 1, y: 1, w: 2, h: 2 }, 0), null);
});

test("axes with very different ranges become a graph; axes for geometry stay", () => {
  const axes = (o) => [{ type: "axes", x: 500, y: 500, unit: 20, xmin: 0, xmax: 5, ymin: 0, ymax: 25, ...o }, { type: "polyline", on: "axes", points: [[0, o.ymax ? 4 : 20], [4, 0]] }];
  assert.equal(graphFromAxes(axes({})).filter((it) => it.type === "graph").length, 1);
  assert.equal(graphFromAxes(axes({ ymax: 5 })).filter((it) => it.type === "graph").length, 0);
});

test("a figure of quantities drawn by hand is sent back once, with nothing on the screen", async () => {
  const items = [WORK, { type: "arrow", from: [600, 700], to: [600, 300] }, { type: "arrow", from: [600, 700], to: [900, 700] }, { type: "polyline", points: [[600, 400], [650, 400], [850, 700]] }, { type: "text", x: 850, y: 710, text: "4.5" }];
  assert.ok(drawnByHand(items));
  const { said, board } = await draw(items);
  assert.match(said, /graph/); assert.equal(board, undefined);
  assert.equal(drawnByHand([{ type: "underline", from: [1, 1], to: [9, 1] }, { type: "text", text: "note" }]), "");
});

test("a choice's letter without a place goes into its question's brackets", async () => {
  const { lettersOf } = await import("../src/point/snap-bracket.js").then((m) => ({ lettersOf: m.letterForCircles }));
  const same = [{ type: "underline", from: [1, 1], to: [9, 1] }];
  assert.equal(lettersOf(same, [], null, { toItem: (v) => v, toItemY: (v) => v, fromItem: (v) => v, fromItemY: (v) => v }), same, "nothing to do leaves the items alone");
});

const CAR = [{ type: "arrow", from: [430, 700], to: [750, 700], label: "t (s)" }, { type: "arrow", from: [450, 750], to: [450, 400], label: "v (m/s)" },
  { type: "polyline", points: [[450, 450], [500, 450], [700, 700]] }, { type: "text", x: 425, y: 450, text: "12" }, { type: "text", x: 490, y: 715, text: "2" }, { type: "text", x: 690, y: 715, text: "8" }];

test("a graph drawn by hand whose corners all have their numbers is read back into its data", async () => {
  const made = graphFromHand([...CAR, WORK], { norm: "live", image: { width: W, height: H } });
  assert.deepEqual(made.map((it) => it.type), ["graph", "text"]);
  assert.deepEqual(made[0].lines[0].points, [[0, 12], [2, 12], [8, 0]]);
  assert.deepEqual([made[0].xAxis.text, made[0].yAxis.text], ["t (s)", "v (m/s)"]);
  const { board, said } = await draw([...CAR, WORK]);
  assert.match(said, /^ok/); clean(board);
  const bare = CAR.filter((it) => it.text !== "8");
  assert.equal(graphFromHand(bare, { norm: "live", image: { width: W, height: H } }), bare, "a corner without its number is not guessed");
  assert.ok(drawnByHand(bare), "it goes back for its data");
});

test("a figure drawn by hand gets a room beside the working, its proportions kept", async () => {
  const force = [{ type: "rect", x: 480, y: 420, w: 60, h: 60 }, { type: "arrow", from: [510, 420], to: [510, 330] }, { type: "arrow", from: [510, 480], to: [510, 570] }, { type: "arrow", from: [540, 450], to: [620, 450] },
    { type: "text", x: 515, y: 320, text: "N" }, { type: "text", x: 515, y: 560, text: "G" }, { type: "text", x: 625, y: 440, text: "F" }];
  const { board, said } = await draw([WORK, ...force]);
  assert.match(said, /^ok/); clean(board);
  const up = board.paths.filter((p) => p.pts.length === 2).map((p) => box(p.pts)), work = words(board).find((q) => q.t.startsWith("First"));
  assert.equal(up.length, 3);
  for (const b of up) assert.ok(!meet({ x0: b.x0 - 2, y0: b.y0 - 2, x1: b.x1 + 2, y1: b.y1 + 2 }, work), "no arrow on the working");
  for (const t of ["N", "G", "F"]) assert.ok(words(board).some((q) => q.t === t), t);
});

test("empty lines between all lines do not make the working twice as long", async () => {
  const text = Array.from({ length: 13 }, (_, i) => `step ${i} of the working`).join("\n\n"), { board } = await draw([{ type: "text", text }, RIDE]);
  assert.ok(!board.paths.some((p) => p.fill && box(p.pts).x1 - box(p.pts).x0 > 300), "it needs no plate over the page");
  clean(board);
});

test("a drawing of many strokes keeps its words as one caption", () => {
  const { items } = tidyItems({ items: [{ type: "freehand", x: 5, y: 9, text: "a path", strokes: [[[1, 1], [1, 90]], [[1, 90], [9, 80]], [[1, 30], [9, 30]]] }] });
  assert.deepEqual(items.map((it) => [it.type, it.text ?? null]), [["line", null], ["line", null], ["line", null], ["text", "a path"]]);
});

test("beside working, a circle by a printed choice is round its letter; without working it stays as it is", () => {
  const lines = [{ tokens: [["B. 25 m", 300, 500, 110, 28]] }], at = { fromX: (v) => v, fromY: (v) => v }, ring = { type: "circle", x: 340, y: 514 };
  assert.equal(choiceAnswers([ring, WORK], lines, at)[0].text, "B.");
  assert.equal(choiceAnswers([ring, { type: "text", text: "a\\nb\\n\\nso c" }], lines, at)[0].text, "B.", "line breaks written as \\n count");
  assert.equal(choiceAnswers([ring], lines, at)[0].text, undefined);
});

test("axes drawn with their names as texts on them keep those names; axes with their line drawn elsewhere go back", () => {
  const axes = { type: "axes", x: 700, y: 700, xmin: 0, xmax: 9, ymin: 0, ymax: 40 }, on = { on: "axes" };
  const made = graphFromAxes([axes, { type: "line", from: [0, 30], to: [2, 30], ...on }, { type: "line", from: [2, 30], to: [8, 0], ...on }, { type: "text", text: "v (m/s)", x: -0.5, y: 40, ...on }, { type: "text", text: "t (s)", x: 9.3, y: 0, ...on }]);
  assert.equal(made.length, 1);
  assert.deepEqual([made[0].xAxis.text, made[0].yAxis.text], ["t (s)", "v (m/s)"]);
  assert.match(drawnByHand([axes, { type: "polyline", points: [[490, 400], [530, 400], [800, 550]] }]), /type: "graph"/);
  assert.equal(drawnByHand([axes, { type: "polyline", points: [[0, 1], [1, 2], [2, 0]], ...on }]), "");
});

test("a row of places without its values goes back a second time, one with them is drawn", () => {
  const row = [{ type: "arrow", from: [700, 350], to: [700, 900] }, ...[350, 410, 590].map((y) => ({ type: "point", x: 700, y }))], named = [...row, { type: "text", text: "0 m", x: 710, y: 350 }, { type: "text", text: "5 m", x: 710, y: 410 }];
  assert.match(drawnByHand(row, { back: true }), /type: "track"/);
  assert.match(drawnByHand(named), /type: "track"/);
  assert.equal(drawnByHand(named, { back: true }), "");
});

test("a long label of a hand-drawn figure stays in the figure's room", async () => {
  const fig = [{ type: "arrow", from: [700, 350], to: [700, 800] }, { type: "arrow", from: [850, 500], to: [850, 800] }, { type: "rect", x: 690, y: 330, w: 20, h: 20 }, { type: "text", x: 860, y: 640, text: "a long name here" }];
  const { board, said } = await draw([WORK, ...fig]);
  assert.match(said, /^ok/); clean(board);
});

test("an answer the working already ends with is not written a second time", async () => {
  const { board } = await draw([{ type: "text", text: "speed: 5 × 2 = 10\ntime: 4 s\ndistance: 10 × 4 = 40 m" }, RIDE, { type: "text", text: "40 m", x: 200, y: 700 }]);
  assert.equal(words(board).filter((q) => /40 m$/.test(q.t)).length, 1);
});

test("a long formula goes on before an equals sign", () => {
  const area = { x: 0, y: 0, w: 300, h: 400 }, d = divide(area, [{ it: {}, i: 0, lines: ["S/T = 5 km / 25 min = 0.2 km/min"] }], [], { most: 24, k: 1 });
  assert.deepEqual(d.words.rows[0].lines, ["S/T = 5 km / 25 min", "= 0.2 km/min"]);
  assert.equal(d.size, 24);
});

test("the page's letter size leaves out the window's bar, small notes and our own windows; a frame is no line to write on", () => {
  const line = (t, y, h) => ({ tokens: [[t, 60, y, 200, h]] }), look = { display: { x: 0, y: 0, width: 1600, height: 1000 }, image: { width: 1600, height: 1000 }, windowImg: { x: 0, y: 0, w: 1600, h: 1000 }, own: [[0, 480, 400, 560]] };
  const words = [line("127.0.0.1", 30, 14), line("a notice of ours, long enough to count", 500, 14), line("the first line of a question", 200, 36), line("the second line of a question", 250, 36), line("a small note", 800, 16)];
  assert.ok(Math.abs(printSize(words, look) - 36 * 0.78) < 0.1);
});

test("working that fits only at the least size gets it, whatever size the steps began at", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `第${i + 1}步`), texts = [{ it: {}, i: 0, lines }], h = (s) => { let v = 100; while (divide({ x: 0, y: 0, w: 300, h: v }, texts, [], { most: s, k: 1 })?.size !== s) v += 1; return v; };
  const room = { x: 0, y: 0, w: 300, h: h(14) };
  assert.equal(divide(room, texts, [], { most: 20.8, k: 1 }).size, 14);
  assert.ok(divide({ ...room, h: h(18) }, texts, [], { most: 20.8, k: 1 }).size > 16, "a larger size that fits stays");
});

test("the graph's own name given as an answer is not written beside the question", async () => {
  const { board, said } = await draw([WORK, RIDE, { type: "text", q: "(1)", text: "s-t", x: 150, y: 635 }]);
  assert.match(said, /^ok/); clean(board);
  assert.ok(!words(board).some((q) => q.t === "s-t"), "s-t is only in the working or nowhere");
});

test("words about the figure name no side, and a heading of it with nothing under it is left out", async () => {
  const { board } = await draw([{ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "t=0s" }, { at: 20, label: "t=2s, v=20m/s" }, { at: 45, label: "t=3s" }] }, { type: "text", x: 660, y: 200, text: "解：\n1. 过程如左所示。\n2. h₃ = 45 m，h₂ = 20 m\n3. Δh = 45 m - 20 m = 25 m\n\n下落过程示意图：" }]);
  const said = words(board).map((w) => w.t).join("\n");
  assert.match(said, /过程如图所示/);
  assert.doesNotMatch(said, /如左|示意图/);
  assert.match(said, /^20 m$/m);
  assert.match(said, /^25 m$/m);
});

test("a dot's name inside its point is read, an answer's note on its place is not written, a figure is named once", () => {
  const { items } = tidyItems({ items: [{ type: "point", point: { label: "1s", x: 404, y: 521 } }, { type: "text", x: 170, y: 522, text: "B (at q4: blank)" }, { type: "text", x: 1, y: 1, text: "f(q2)" }] });
  assert.deepEqual(items.map((it) => [it.label ?? it.text, it.q]), [["1s", undefined], ["B", "4"], ["f(q2)", undefined]]);
});

test("\"as in the figure on the right, the segment figure\" names it once", async () => {
  const { board } = await draw([{ type: "track", dir: "right", stops: [{ at: 0, label: "A" }, { at: 180, label: "M" }, { at: 300, label: "B" }] }, { type: "text", x: 660, y: 200, text: "(1) 3小时后相遇。\n(2) 如右图线段图所示。" }]);
  assert.match(words(board).map((w) => w.t).join(""), /如线段图所示/);
});
