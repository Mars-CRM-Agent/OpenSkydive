// What planners leave out of a figure given as data, or say in another place, and what the program makes of it: axes
// without names or units, a stretch as an item of its own, a difference as a place, no figure at all, a dialog over the
// page, and silence after a drawing was sent back (macOS, 2026-12-27). The pages and the questions are made up.
import { setLine } from "../src/point/set-line.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { textCorners } from "../src/point/board.js";
import { choiceAnswers } from "../src/point/choice-answer.js";
import { axisNames } from "../src/point/axis-names.js";
import { dataItem, foldSpans } from "../src/point/data-items.js";
import { figureMissing } from "../src/point/hand-drawn.js";
import { printSize, layOut, pageRules } from "../src/point/lay-out.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { drawHeld, guardMarks, runMark } from "../src/point/mark-run.js";
import { mathText } from "../src/point/mathtext.js";
import { overRects } from "../src/point/own-windows.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { drawTrack } from "../src/point/track.js";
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

const WORK = "Up to 8 s it speeds up.\nThen it keeps 24 m/s.\nDistance: 96 + 48 = 144 m";
const graph = (o) => dataItem({ type: "graph", points: [[0, 0], [8, 24], [10, 24]], ...o }).item;
const names = (g) => [g.xAxis.text, g.yAxis.text];

test("axes without names take them from the title, the page or the unit", () => {
  assert.deepEqual(names(axisNames([graph({ title: "$v-t$ 图像", xunit: "s", yunit: "m/s" })])[0]), ["t (s)", "v (m/s)"]);
  assert.deepEqual(names(axisNames([graph({ xunit: "min", yunit: "km" })], ["(1) 画出全程的 s—t 图像。"])[0]), ["t (min)", "s (km)"]);
  assert.deepEqual(names(axisNames([graph({})], ["画出速度-时间图像"])[0]), ["时间", "速度"]);
  assert.deepEqual(names(axisNames([graph({ xunit: "s", yunit: "m/s" })])[0]), ["t (s)", "v (m/s)"]);
  assert.deepEqual(names(axisNames([graph({ xname: "x", yname: "y" })], ["the v-t graph"])[0]), ["x", "y"], "given names stay");
  assert.deepEqual(names(axisNames([graph({})], ["see pages 3-4 of the graph book"])[0]), ["x", "y"], "nothing says them");
});

test("an axis takes the one unit its own values are printed with", () => {
  assert.deepEqual(names(axisNames([graph({ xname: "t", yname: "v" })], ["8 s 后速度达到 24 m/s"])[0]), ["t (s)", "v (m/s)"]);
  assert.deepEqual(names(axisNames([graph({ xname: "p", yname: "q" })], ["8 s", "8 km", "24 m/s²"])[0]), ["p", "q (m/s²)"], "two units for one value say nothing");
  assert.deepEqual(names(axisNames([graph({ xname: "t", yname: "v" })], ["8 s", "8 km", "24 m/s²"])[0]), ["t (s)", "v"], "a unit fits what the axis is of");
  assert.deepEqual(names(axisNames([graph({ xname: "x", yname: "y" })], ["18 s", "324 m"])[0]), ["x", "y"], "parts of other numbers do not count");
  assert.deepEqual(names(axisNames([graph({ xname: "t", xunit: "min", yname: "s", points: [[0, 0], [10, 2], [20, 5]] })], ["2 km", "5 min", "2 + 3 = 5 km"])[0]), ["t (min)", "s (km)"], "the other axis's unit is not its own");
});

test("a stretch given as a track of its own joins the track with the stops", () => {
  const out = foldSpans([{ type: "text", text: "a" }, { type: "track", unit: "m", stops: [{ at: 0 }, { at: 12 }, { at: 27 }] }, { type: "track", from: 12, to: 27, label: "3rd second" }]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[1].spans, [{ from: 12, to: 27, label: "3rd second" }]);
  const alone = dataItem({ type: "track", from: 12, to: 27, unit: "m", dir: "down", label: "3rd second" }).item;
  assert.deepEqual([alone.stops.map((s) => s.at), alone.spans[0].label], [[12, 27], "3rd second"]);
});

test("a difference among the places is the stretch between them", () => {
  const t = dataItem({ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "0 s" }, { at: 12, label: "2 s" }, { at: 27, label: "3 s" }, { at: 15, label: "Δh=15" }] }).item;
  assert.deepEqual([t.stops.map((s) => s.at), t.spans], [[0, 12, 27], [{ from: 12, to: 27, label: "Δh=15" }]]);
});

test("a stop's name does not say its value twice, and a counter is no unit", () => {
  const { item } = dataItem({ type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "0 (start)" }, { at: 12, label: "12 (t=2 s)" }, { at: 27, label: "27 m (t=3 s)" }] });
  const said = drawTrack(item, { x: 0, y: 0, w: 400, h: 400 }, { size: 16 }).texts.map((t) => t.lines.join(" "));
  for (const t of ["start", "t=2 s", "t=3 s", "12 m", "27 m"]) assert.ok(said.includes(t), `${t} in ${said}`);
  assert.equal(dataItem({ type: "track", unit: "点", stops: [{ at: -3 }, { at: 5 }] }).item.unit, "");
});

test("seconds of a fall with no direction are asked about once", () => {
  const call = { type: "track", unit: "s", stops: [{ at: 0 }, { at: 1 }, { at: 2 }] };
  assert.match(dataItem(call).problem, /its stops are times/);
  assert.equal(dataItem(call, 0, { again: true }).item.dir, "right");
  assert.ok(dataItem({ ...call, dir: "right" }).item, "a timeline says so");
});

test("times whose names say the distance are places at that distance", () => {
  const t = dataItem({ type: "track", dir: "down", name: "t", unit: "s", stops: [{ at: 0, label: "t=0 s, h=0" }, { at: 2, label: "t=2 s, h₂=12 m" }, { at: 3, label: "t=3 s, h₃=27 m" }], spans: [{ from: 2, to: 3, label: "3rd second" }] }).item;
  assert.deepEqual([t.dir, t.unit, t.stops.map((s) => s.at), t.spans[0].from, t.spans[0].to], ["down", "m", [0, 12, 27], 12, 27]);
});

test("a track without a direction goes the way the request says", () => {
  const dir = (said, more) => dataItem({ unit: "m", stops: [{ at: 0 }, { at: 12 }], ...more }, 0, { said }).item.dir;
  assert.deepEqual([dir("画出下落过程示意图"), dir("draw how it rises"), dir("讲一下这道竖直上抛题"), dir("画出数轴"), dir("画出下落过程示意图", { dir: "right" })], ["down", "up", "up", "right", "right"]);
  assert.equal(tidyItems({ items: [{ type: "circle, green, with", x: 5, y: 5, r: 9 }] }).items[0].type, "circle");
});

test("working without the figure that was asked for goes back once", () => {
  const arrow = { type: "arrow", from: [600, 600], to: [600, 500] }, text = { type: "text", text: WORK };
  for (const said of ["写出解题思路，并画出运动过程示意图", "并画出 VT 图像", "solve it and draw a diagram of the fall"]) assert.match(figureMissing([text, arrow], said), /track/, said);
  assert.equal(figureMissing([text, arrow], "写出解题思路"), "", "no figure asked for");
  assert.equal(figureMissing([text, graph({})], "并画出 v-t 图像"), "");
  assert.equal(figureMissing([{ type: "text", text: "a note" }, arrow], "画一个示意图"), "", "a note is no working");
});

test("working under a lone arrow is set beside it", async () => {
  const b = (await draw([{ type: "arrow", from: [600, 600], to: [600, 420] }, { type: "text", x: 450, y: 400, size: 14, text: WORK }], { state: { refused: 1, fixes: 0 } })).board;
  clean(b);
  const [text] = words(b).filter((t) => /144/.test(t.t)), arrow = box(b.paths.flatMap((p) => p.pts));
  assert.ok(!meet(text, arrow), JSON.stringify({ text, arrow }));
});

test("a ring named with its letter answers the choice question", () => {
  const line = (t, x, y) => ({ tokens: [[t, x, y, t.length * 16, 24]] }), lines = [line("4.它的位移是()", 60, 200), line("A.96m", 60, 300), line("B.144m", 360, 300)];
  const out = choiceAnswers([{ type: "circle", x: 370, y: 312 }, { type: "text", text: WORK }, { type: "text", text: "B", beside: 0 }], lines, { fromX: (v) => v, fromY: (v) => v });
  assert.deepEqual(out.map((it) => it.text), ["B.", WORK]);
});

test("the letters follow the largest print of the page, not a long small line of a browser", () => {
  const look = { dpi: 1, display: { x: 0, y: 0, width: W }, image: { width: W } }, line = (t, h) => ({ tokens: [[t, 60, 200, t.length * h * 0.5, h]] });
  const size = printSize([line("a hint of the browser in small print that goes on and on for a while and says little", 14), line("a question in large print", 32), line("and its second line", 32)], look);
  assert.ok(size > 22, String(size));
});

test("nothing is laid out under a dialog of another app", async () => {
  const dialog = { owner: "Some Tool", over: true, x: 660, y: 40, width: 300, height: 260 };
  const b = (await draw([{ type: "text", x: 450, y: 100, text: WORK }, { type: "graph", xname: "t", yname: "v", points: [[0, 0], [8, 24], [10, 24]] }], { windows: [{ owner: "OpenSkydive", ...HUD }, dialog] })).board;
  clean(b);
  for (const t of words(b)) assert.ok(!meet(t, { x0: 660, y0: 40, x1: 960, y1: 300 }), t.t);
});

test("windows over the page: in front of it, of some size, not our own and not a whole screen", () => {
  const page = { id: 5, x: 0, y: 0, width: 1000, height: 800 }, display = { x: 0, y: 0, width: 1600, height: 1000 }, win = (o) => ({ id: 1, owner: "App", shows: true, x: 100, y: 100, width: 300, height: 200, ...o });
  assert.deepEqual(overRects([win({}), page], page, display), [[100, 100, 400, 300]]);
  for (const o of [{ owner: "OpenSkydive.Win" }, { cloak: 2 }, { shows: false }, { width: 20 }, { x: 1100 }, { x: 0, y: 0, width: 1600, height: 1000 }]) assert.deepEqual(overRects([win(o), page], page, display), [], JSON.stringify(o));
  assert.deepEqual(overRects([page, win({})], page, display), [], "behind the page");
  assert.deepEqual(overRects([win({ over: true, shows: undefined, id: undefined })], page, display), [[100, 100, 400, 300]], "a Mac look marks them");
});

test("Δ stays with its letter", () => assert.equal(mathText("\\Delta h = 15"), "Δh = 15"));

test("a drawing sent back and never sent again is drawn as it was", async () => {
  const p = page(8), events = [], take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [], png: p.png });
  const run = { emit: (e) => events.push(e), take, said: ["写出解题思路，并画出示意图"], saidMessages() { return this.said.map((content) => ({ content })); }, rt: {}, context: {} };
  guardMarks(run);
  assert.equal(await drawHeld(run), null, "nothing was sent back");
  const r = await runMark(run, { items: [{ type: "text", x: 700, y: 300, text: WORK }] });
  assert.match(r.text, /nothing was drawn/i);
  assert.match(await drawHeld(run), /drawn as they were/);
  assert.ok(events.some((e) => e.board?.texts?.length), "the working is on the screen");
});

test("an answer the working ends with is not written again beside the question, whatever rules the page has", async () => {
  const working = "Steps:\nx1 = 20 × 0.5 = 10 m\nx2 = 20 × 4 / 2 = 40 m\nTotal = 10 + 40 = 50 m";
  const items = [{ type: "text", text: working }, graph({ xname: "t", yname: "v", points: [[0, 20], [4, 0]] }), { type: "text", text: "50 m", q: "2", x: 60, y: 300 }, { type: "point", x: 90, y: 500, open: true }];
  const p = page(8), { look: l } = await readLook({ take: async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [], png: p.png }), ocr: async () => p.lines, norm: "live" });
  const out = layOut(items, { look: l, sp: { s: 1, ox: 0, oy: 0, nx: 1, ny: 1 }, words: [], rules: [{ x0: 500, x1: 800, y: 700 }, { x0: 500, x1: 800, y: 780 }] });
  assert.ok(out.items[2].merged, "the answer stands in the working");
  assert.ok(out.items[3].merged, "a dot with no name says nothing");
  const kept = layOut(items, { look: l, sp: { s: 1, ox: 0, oy: 0, nx: 1, ny: 1 }, words: [], rules: [{ x0: 50, x1: 200, y: 310 }] });
  assert.ok(!kept.items[2].merged, "it stands on a blank of its own");
  // What is left over beside a figure given as data (macOS, 2026-12-27).
  const words = [300, 330, 360].map((y) => ({ tokens: [["some words of the question", 40, y, 300, 20]] })), sp = { s: 1, ox: 0, oy: 0, nx: 1, ny: 1 }, set = (...more) => layOut([items[0], items[1], ...more], { look: l, sp, words, rules: [] });
  const hours = (text, x, y, rules = []) => layOut([{ type: "text", text: "60 + 40 = 100 km/h\n300 / 100 = 3 h\n3小时后相遇" }, items[1], { type: "text", text, x, y }], { look: l, sp, words, rules }).items[2].merged;
  assert.ok(hours("3小时", 60, 400) && !hours("5小时", 60, 400), "a result the working says, small under the question");
  assert.ok(hours("(1) 受力示意图：", 1000, 150, [{ x0: 640, x1: 1580, y: 160 }]), "the figure's own heading on the frame of the answer area");
  assert.ok(set({ type: "arrow", from: [100, 420], to: [100, 290] }).items[2].merged, "an arrow with no words through the question");
  assert.ok(set({ type: "arrow", from: [100, 620], to: [108, 612] }).items[2].merged, "the head of an axis by itself");
  assert.ok(!set({ type: "arrow", from: [100, 420], to: [100, 290], snapped: true }).items[2].merged, "one that points at something stays");
  assert.ok(set({ type: "point", x: 60, y: 400, text: "B" }, { type: "circle", x: 60, y: 400, text: "B. 5 m" }).items[2].merged, "the ring's own letter");
  assert.ok(!JSON.stringify(set({ type: "text", text: "50 m\n2", x: 60, y: 300 }).texts).includes('"2"'), "a result with the question's number");
  // The result in words, and "x2 = 40 m" by itself: "总距离为 50m" stood alone at the foot of the frame (macOS, 2026-12-27).
  for (const [text, gone] of [["总距离为 50 m", true], ["x2 = 40 m", true], ["总距离为 60 m", false]]) {
    const again = layOut([items[0], items[1], { type: "text", text }], { look: l, sp: { s: 1, ox: 0, oy: 0, nx: 1, ny: 1 }, words: [], rules: [] });
    assert.equal(!JSON.stringify(again.texts).replace(/\s/g, "").includes(text.replace(/\s/g, "")), gone, text);
  }
});

test("a dialog's edges, and a rule it cuts in two, are no blanks", () => {
  const rules = [{ x0: 60, x1: 595, y: 300 }, { x0: 875, x1: 1200, y: 300 }, { x0: 634, x1: 836, y: 220 }, { x0: 60, x1: 300, y: 600 }];
  assert.deepEqual(pageRules({ over: [[604, 220, 866, 396]] }, rules), [rules[3]]);
});

test("a track's unit is the one its places are printed with; a step keeps its number, a last row more than two characters", () => {
  const t = { type: "track", dir: "down", name: "", unit: "", bare: true, stops: [{ at: 0, label: "0 (0s)" }, { at: 5, label: "5 (1s)" }, { at: 20, label: "20 (2s)" }, { at: 45, label: "45 (3s)" }], spans: [] };
  assert.equal(axisNames([t], ["h = 45 m", "h = 20 m"])[0].unit, "m");
  assert.equal(axisNames([t], ["45 m", "20 s"])[0].unit, "", "two units: none");
  const four = setLine("4. 第2秒内距离 = h(2) - h(1) = 15m", 10, 130).lines;
  assert.notEqual(four[0].trim(), "4.");
  assert.ok([...setLine("自由落体运动是初速度为零的匀加速直线运动。", 10, 195).lines.at(-1)].length > 3);
});

test("working alone after a stray dot still lacks its figure, and words added to a figure do not", async () => {
  const text = { type: "text", x: 450, y: 400, text: "1. a = 1 m\\n2. b = 2 m\\n3. c = 3 m" }, said = "写出解题思路，并画出示意图", state = { refused: 1, fixes: 0, said, last: { drawn: true, left: [] } };
  await draw([text], { state });
  assert.ok(state.last.left.some((n) => /^still not right: the user asked for a figure/.test(n)), state.last.left.join());
  const track = { type: "track", dir: "up", unit: "m", stops: [{ at: 0, label: "A" }, { at: 1, label: "B" }, { at: 3, label: "C" }] }, own = { refused: 1, fixes: 0, said };
  await draw([track, text], { state: own });
  assert.equal(own.figure, true);
  await draw([text], { state: own });
  assert.ok(!own.last.left.some((n) => /asked for a figure/.test(n)), own.last.left.join());
});

test("a figure drawn by hand without the working asked for goes back, and does not count as done", async () => {
  const said = "写出解题思路，并画出受力示意图", hand = [[600, 500], [600, 700], [500, 600], [720, 600]].map((to) => ({ type: "arrow", from: [600, 600], to })), names = [["N", 610, 480], ["G=20N", 610, 710], ["f=4N", 440, 595], ["F=10N", 730, 595]].map(([text, x, y]) => ({ type: "text", text, x, y }));
  const state = { refused: 0, fixes: 0, said }, first = await draw([...hand, ...names], { state });
  assert.match(first.said, /nothing was drawn: .*asked for the working too/);
  await draw([...hand, ...names], { state });
  assert.ok(state.last.left.some((n) => /^still not right: .*the working too/.test(n)), state.last.left.join());
});

test("on a wide screen the writing keeps to the page's own large print", () => {
  const line = (t, y) => ({ tokens: [[t, 40, y, 600, 40]] }), words = [line("a question in large print", 300), line("and its second line", 360)], look = (width) => ({ dpi: 1, display: { x: 0, y: 0, width, height: width * 0.5625 }, image: { width: 1600, height: 900 } });
  assert.ok(printSize(words, look(2560)) > 42 && printSize(words, look(2560)) < 50);
  assert.ok(Math.abs(printSize(words, look(1470)) - 40 * 0.78 * 1470 / 1600) < 0.01);
});
