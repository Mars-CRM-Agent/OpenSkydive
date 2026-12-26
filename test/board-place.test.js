// The screen board's look, placement fixes and events (docs/screen-board.md): empty areas from the picture, text
// moved off print before it shows, underlines dropped under their line, one fix request per look, and the mark
// events the apps decode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { inkGrid, emptyAreas, takeLook, forgetLook } from "../src/point/look.js";
import { markScreen, mcpMark, markOut } from "../src/point/mark.js";
import { clearRun } from "../src/point/board-clear.js";
import { switchRun } from "../src/agent/switch.js";
import { seatOnBlanks } from "../src/point/place.js";
import { textWidth } from "../src/point/board.js";

// A 400x200 picture: dark desktop on the left half, a white page on the right with one line of "print" at y 40-55.
function page() {
  const width = 400, height = 200, data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, onPage = x >= 200;
    let v = onPage ? 250 : 30;
    if (onPage && y >= 40 && y < 55 && x >= 220 && x < 360 && (x + y) % 4 < 2) v = 20; // print
    if (onPage && y === 150 && x >= 220 && x < 300) v = 20; // a blank's underline
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { width, height, data };
}
const take = async () => ({ display: { x: 0, y: 0, width: 200, height: 100 }, dpi: 1, window: { id: 77, pid: 9, owner: "Preview", title: "paper", x: 100, y: 0, width: 100, height: 100 }, png: encodePng(page()) });
const encode = async (png) => png;

test("the grid finds print and the empty areas", () => {
  const g = inkGrid(page());
  assert.equal(g.ink[Math.floor(45 / 10) * g.cols + 25], 1);
  assert.equal(g.ink[5 * g.cols + 5], 0);
  const areas = emptyAreas(g, { minW: 60, minH: 60 });
  assert.ok(areas[0].w >= 190 && areas[0].x === 0, JSON.stringify(areas));
});

test("a look returns the picture, its space and the front window, and items follow it", async () => {
  const events = [];
  const look = await markScreen({ args: { look: true }, emit: (e) => events.push(e), context: { board: { norm: false } }, take });
  assert.ok(look.image?.length > 0);
  assert.match(look.text, /in this picture's pixels \(400x200/);
  assert.match(look.text, /front window \(Preview: paper\) spans x 200-400, y 0-200/);
  assert.equal(events.length, 0);
});

test("text over print moves off it before it shows; an underline drops under its line", async () => {
  forgetLook();
  const { takeLook: tl } = await import("../src/point/look.js");
  await tl({ take, encode });
  const events = [];
  const text = await markScreen({ args: { items: [
    { type: "text", x: 230, y: 40, text: "答案 x≥-3", size: 14 },
    { type: "underline", from: [220, 47], to: [360, 47], color: "red" },
    { type: "text", x: 210, y: 128, text: "4", size: 14 },
  ] }, emit: (e) => events.push(e) });
  assert.match(text, /^ok: 2 text block\(s\) and 1 stroke\(s\)/);
  assert.match(text, /moved off the print/);
  const board = events[0].board;
  assert.deepEqual(board.anchor, { id: 77, pid: 9, x: 100, y: 0, width: 100, height: 100 });
  const moved = board.texts.find((t) => t.item === 0);
  assert.ok(moved.x !== 230 || moved.y !== 40, "the answer over print was moved");
  assert.doesNotMatch(text, /item 1 \(text "[^"]*"\) covers print/);
  const blank = board.texts.find((t) => t.item === 2);
  // Meant for the blank (written a little left of it): seated on its underline (picture row 150, screen y 75), centred.
  assert.ok(Math.abs(blank.y + blank.size * 1.12 + 2 - 75) < 1, `seated above the underline: ${blank.y}`);
  assert.ok(blank.x > 112 && blank.x < 148, `centred on the blank (screen x 110-150): ${blank.x}`);
  const under = board.paths.find((p) => p.underline);
  assert.ok(under.pts[0][1] >= 27.5, `underline under the print: ${under.pts[0][1]}`);
});

test("one fix request per look, then what is left is reported", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const items = [{ type: "text", x: 210, y: 40, text: "一段很长的解题过程会压到整行印刷文字上面去" + "啊".repeat(300), size: 15 }, { type: "text", x: 210, y: 40, text: "重叠", size: 15 }];
  const first = await markScreen({ args: { items }, emit: () => {} });
  assert.match(first, /Fix now: /);
  const second = await markScreen({ args: { items, clear: true }, emit: () => {} });
  assert.match(second, /Left as drawn: /);
  assert.doesNotMatch(second, /Fix now/);
});

test("mark events: a board, a fix call that wipes first, a clear; classic marks unchanged", async () => {
  forgetLook();
  const events = [];
  const noLook = await markScreen({ args: { items: [{ type: "circle", x: 50, y: 60, r: 10, color: "green" }] }, emit: (e) => events.push(e) });
  assert.match(noLook, /screen coordinates/);
  assert.equal(events[0].type, "mark"); assert.equal(events[0].shape, "board"); assert.equal(events[0].board.anchor, undefined);
  assert.equal(events[0].board.paths[0].color, "#30D158");
  await markScreen({ args: { clear: true, items: [{ type: "text", x: 1, y: 1, text: "a" }] }, emit: (e) => events.push(e) });
  assert.equal(events[1].clear, true);
  assert.match(await markScreen({ args: { clear: true }, emit: (e) => events.push(e) }), /cleared/);
  assert.deepEqual(events[2], { type: "mark", clear: true, shape: "board" });
  await markScreen({ args: { x: 5, y: 6 }, emit: (e) => events.push(e) });
  assert.deepEqual(events[3], { type: "mark", x: 5, y: 6, seconds: 6, shape: "ring" });
});

test("a look goes to an MCP decider as an image; text results stay text", () => {
  const r = mcpMark({ text: "ok: look", image: Buffer.from([0xff, 0xd8, 0xff]) });
  assert.equal(r.content[1].type, "image"); assert.equal(r.content[1].mimeType, "image/jpeg");
  assert.deepEqual(mcpMark("error: no"), { content: [{ type: "text", text: "error: no" }], isError: true });
  assert.deepEqual(markOut("ok"), { text: "ok" });
});

test("擦掉 wipes the board with no model turn", async () => {
  const published = [];
  const runs = { threads: { current: null }, runs: new Map(), publish: (e) => published.push(e), rt: { cfg: { providers: [] }, log: () => {} } };
  assert.equal(clearRun(runs, "打开计算器"), null);
  const run = switchRun(runs, "擦掉");
  assert.equal(run.result.text, "已擦掉屏幕上的书写。");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(published[0].type, "mark"); assert.equal(published[0].clear, true);
  assert.equal(published[1].type, "final");
});

test("working that runs out of its empty area onto the page is set smaller to fit, or broken into lines there", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const events = [];
  // The dark area is x 0-200 of the picture (screen 0-100): a line of about 120 points would run onto the page.
  const text = await markScreen({ args: { items: [
    { type: "text", x: 10, y: 120, text: "1. x + 3 ≥ 0 ⇒ x ≥ -3 so", size: 20, color: "white" },
    { type: "text", x: 10, y: 160, text: "a longer line of working that cannot fit", size: 20, color: "white" },
  ] }, emit: (e) => events.push(e) });
  const [fitted, long] = events[0].board.texts;
  assert.ok(fitted.size < 10 && fitted.size >= 7.5, `set smaller: ${fitted.size}`);
  assert.ok(long.lines.length > 1, "a line too long for the area is broken");
  assert.ok(long.x + Math.max(...long.lines.map((l) => textWidth(l, long.size))) <= 100, "it stays off the page");
  assert.doesNotMatch(text, /runs out of its empty area/);
});

test("a board request that answers without drawing is sent back once to draw", async () => {
  const { guardDrawn } = await import("../src/point/board-run.js");
  const seen = [];
  const run = { emit: (e) => seen.push(e), verifier: { review: async () => ({ ok: true }) } };
  guardDrawn(run);
  assert.match((await run.verifier.review()).push, /Nothing is drawn on the screen in this request yet/);
  assert.deepEqual(await run.verifier.review(), { ok: true }, "only once");
  const drawn = { emit: (e) => seen.push(e), verifier: { review: async () => ({ ok: true }) } };
  guardDrawn(drawn);
  drawn.emit({ type: "mark", shape: "board", board: { id: "x" } });
  assert.deepEqual(await drawn.verifier.review(), { ok: true });
  assert.equal(seen.length, 1);
});

test("擦掉 after a finished run (the bar continues it with a steer) still wipes with no model turn", async () => {
  const { RunManager } = await import("../src/agent/runs.js");
  const published = [];
  const runs = Object.create(RunManager.prototype);
  Object.assign(runs, { threads: { current: null }, runs: new Map(), publish: (e) => published.push(e), rt: { cfg: { providers: [] }, log: () => {} }, early: { into: (_t, c) => c } });
  const prev = { id: "p", result: { ok: true }, provider: "openskydive-cloud", threadId: null, speak: false };
  runs.runs.set("p", prev);
  runs.find = (id) => runs.runs.get(id);
  const run = runs.steer("p", "擦掉");
  assert.equal(run.result.text, "已擦掉屏幕上的书写。");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(published[0].clear, true);
});

test("an answer the planner wrote in the margin goes onto the blank of its line", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const events = [];
  // The blank's underline runs at picture row 150 (screen y 75), x 220-300 (screen 110-150); the answer sits at the far right.
  await markScreen({ args: { items: [{ type: "text", x: 370, y: 134, text: "watered", size: 14 }] }, emit: (e) => events.push(e) });
  const t = events[0].board.texts[0];
  assert.ok(t.x >= 108 && t.x < 150, `onto the blank: ${t.x}`);
});

test("an answer that slid one line under its blank goes back up onto it", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const events = [];
  // The blank's underline is at screen y 75 (x 110-150); the answer was written just under the next line.
  await markScreen({ args: { items: [{ type: "text", x: 230, y: 160, text: "the most", size: 14 }] }, emit: (e) => events.push(e) });
  const t = events[0].board.texts[0];
  assert.ok(Math.abs(t.y + t.size * 1.12 + 2 - 75) < 1, `seated on the blank above: ${t.y}`);
});

test("a fix sent again without clear replaces the board instead of doubling it; a new board does not", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const events = [];
  const items = [{ type: "text", x: 10, y: 120, text: "watered", size: 14 }, { type: "text", x: 10, y: 150, text: "bigger", size: 14 }];
  await markScreen({ args: { items }, emit: (e) => events.push(e) });
  await markScreen({ args: { items }, emit: (e) => events.push(e) });
  await markScreen({ args: { items: [{ type: "text", x: 10, y: 180, text: "other", size: 14 }] }, emit: (e) => events.push(e) });
  assert.equal(events[0].clear, undefined);
  assert.equal(events[1].clear, true, "the same words again replace");
  assert.equal(events[2].clear, undefined, "new words add");
});

test("a numbered answer in the margin lands on its blank without its number", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const events = [];
  await markScreen({ args: { items: [{ type: "text", x: 370, y: 128, text: "2. watered", size: 14 }] }, emit: (e) => events.push(e) });
  const t = events[0].board.texts[0];
  assert.equal(t.lines[0], "watered");
  assert.ok(t.x >= 108 && t.x < 150, `onto the blank: ${t.x}`);
});

test("a figure's point letters and labels next to its shapes stay where the planner put them", async () => {
  forgetLook();
  await takeLook({ take, encode });
  const events = [];
  // Under the blank of the first line: a point letter, and a number beside a drawn segment.
  await markScreen({ args: { items: [
    { type: "line", from: [230, 100], to: [290, 100] },
    { type: "text", x: 225, y: 135, text: "A", size: 14 },
    { type: "text", x: 265, y: 135, text: "70", size: 14 },
  ] }, emit: (e) => events.push(e) });
  // Picture row 150 is the blank (screen y 75): neither label is seated on it.
  for (const t of events[0].board.texts) assert.ok(Math.abs(t.y + t.size * 1.12 + 2 - 75) >= 1, `${t.lines[0]} left off the blank: ${t.y}`);
});

test("a numbered list of answers beside the page goes onto the blanks in reading order", () => {
  // A 40 x 30 grid of 10 px cells, picture = screen: blanks on rows 5 (cells 3-8) and 12 (cells 10-16).
  const cols = 40, rows = 30, n = cols * rows, grid = { cell: 10, cols, rows, ink: new Uint8Array(n), inkY: new Float32Array(n), inkH: new Uint8Array(n), lum: new Uint8Array(n).fill(240) };
  for (const [r, c0, c1] of [[5, 3, 9], [12, 10, 17]]) for (let c = c0; c < c1; c++) { grid.ink[r * cols + c] = 1; grid.inkY[r * cols + c] = r * 10 + 8; grid.inkH[r * cols + c] = 1; }
  const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 }, dpi: 1, grid };
  const texts = [{ item: 0, x: 300, y: 200, size: 14, lines: ["2. watered"] }, { item: 1, x: 300, y: 180, size: 14, lines: ["1. started"] }];
  const boxes = texts.map((t) => ({ item: t.item, kind: "text", x: t.x, y: t.y, w: 70, h: 16 }));
  seatOnBlanks(look, texts, boxes);
  const near = (t, y, x0, x1) => Math.abs(t.y + t.size * 1.12 + 2 - y) < 1 && t.x >= x0 && t.x < x1;
  assert.equal(texts[1].lines[0], "started");
  assert.ok(near(texts[1], 58, 30, 90), `1 on the first blank: ${texts[1].x},${texts[1].y}`);
  assert.equal(texts[0].lines[0], "watered");
  assert.ok(near(texts[0], 128, 100, 170), `2 on the second blank: ${texts[0].x},${texts[0].y}`);
});

test("a board request clears earlier writing before it looks at the screen", async () => {
  const { boardFirst } = await import("../src/point/board-run.js");
  const order = [], pushed = [];
  const run = { id: "r1", clearMs: 0, saidMessages: () => [{ role: "user", content: "做这张试卷" }], emit: (e) => order.push(e), status: () => order.push("status"), thread: { push: (m) => pushed.push(m) } };
  await boardFirst(run);
  assert.deepEqual(order.find((e) => e?.type === "mark"), { type: "mark", clear: true, shape: "board" });
  assert.equal(pushed.length, 1, "then the look goes into the thread");
});

test("an angle label that runs into a point letter steps aside", async () => {
  const { separateLabels } = await import("../src/point/place.js");
  const texts = [{ x: 100, y: 100, size: 16, lines: ["A"], item: 0 }, { x: 104, y: 102, size: 16, lines: ["150°"], item: 1 }];
  assert.deepEqual(separateLabels(texts), [2]);
  assert.ok(texts[1].x >= 100 + 16 * 0.58, `clear of "A": ${texts[1].x}`);
  assert.deepEqual(separateLabels([{ x: 0, y: 0, size: 16, lines: ["A"], item: 0 }, { x: 40, y: 0, size: 16, lines: ["B"], item: 1 }]), [], "apart: unchanged");
});

test("a drawn line through a block of working is named; one beside it is not", async () => {
  const { selfOverlaps } = await import("../src/point/place.js");
  const texts = [{ x: 100, y: 100, size: 16, lines: ["1. 分母 x - 1 ≠ 0", "2. 化简 y = x + 1"], item: 0 }];
  const through = [{ item: 1, pts: [[90, 140], [300, 90]] }], beside = [{ item: 1, pts: [[90, 200], [300, 260]] }];
  assert.match(selfOverlaps([], through, texts).join(), /item 1 \(text\) is crossed by the stroke of item 2/);
  assert.deepEqual(selfOverlaps([], beside, texts), []);
});

test("an answer that names its question goes on that question's blank, not the nearest one", async () => {
  const { questionBlanks } = await import("../src/point/place-question.js");
  const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 } };
  // Questions 10-12 a line apart, each with a blank; Windows reads "1 1 ." for "11.".
  const lines = [
    { text: "10. 若 a = 3，则 a - b = ____", tokens: [["10.", 20, 100, 20, 14], ["a - b =", 150, 100, 40, 14]] },
    { text: "1 1 . 1/2 + 1/3 = ____", tokens: [["1", 20, 130, 6, 14], ["1", 27, 130, 6, 14], [".", 34, 130, 4, 14], ["1/3 =", 150, 130, 40, 14]] },
    { text: "12. 若 3(x - 1) = 9，则 x = ____", tokens: [["12.", 20, 160, 20, 14], ["x =", 160, 160, 30, 14]] },
  ];
  const blanks = [{ x0: 200, x1: 260, y: 114 }, { x0: 200, x1: 260, y: 144 }, { x0: 200, x1: 260, y: 174 }];
  // "5/6" was written up at question 10's height; with q it still goes to question 11's blank.
  const got = questionBlanks([{ type: "text", text: "5/6", q: "11", x: 200, y: 100 }, { type: "text", text: "4", q: 12 }], lines, blanks, look);
  assert.deepEqual([...got], [[0, 1], [1, 2]]);
});

test("an answer with q and no coordinates is put at its question's blank", async () => {
  const { placeByQuestion } = await import("../src/point/place-question.js");
  const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 } };
  const lines = [{ text: "1. x =", tokens: [["1.", 20, 100, 14, 14], ["x =", 150, 100, 30, 14]] }, { text: "2. y =", tokens: [["2.", 20, 130, 14, 14], ["y =", 150, 130, 30, 14]] }];
  const blanks = [{ x0: 200, x1: 260, y: 114 }, { x0: 200, x1: 260, y: 144 }];
  const [a, b] = placeByQuestion([{ type: "text", text: "5", q: "2" }, { type: "text", text: "7", x: 1, y: 1 }], lines, blanks, look, { toItem: (v) => v, toItemY: (v) => v });
  assert.deepEqual([a.x, a.y], [202, 122]);
  assert.deepEqual([b.x, b.y], [1, 1], "given coordinates are kept");
});

test("the stroke of 一 or a minus read as print is not a blank", async () => {
  const { withoutPrintedStrokes } = await import("../src/point/place-question.js");
  const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 } };
  // Windows reads characters one by one: "7 . 一 个 三" with 一 at x 60-74; the real blank is at 200-260.
  const lines = [{ text: "7 . 一 个 三 角 形", tokens: [["7", 20, 100, 8, 14], [".", 30, 100, 4, 14], ["一", 60, 100, 14, 14], ["个", 76, 100, 14, 14]] }];
  const blanks = [{ x0: 58, x1: 76, y: 107 }, { x0: 200, x1: 260, y: 114 }];
  assert.deepEqual(withoutPrintedStrokes(blanks, lines, look), [blanks[1]]);
});

test("a short stroke with letters against both ends is a character, not a blank", async () => {
  const { blanksOf } = await import("../src/point/place.js");
  // Row 5: "7 . 一 个" as cells: tall letters at 1-2, a thin stroke at 3-5 (一), a tall letter at 6; a real blank at 10-17.
  const cols = 30, rows = 12, n = cols * rows, grid = { cell: 10, cols, rows, ink: new Uint8Array(n), inkY: new Float32Array(n), inkH: new Uint8Array(n), lum: new Uint8Array(n).fill(240) };
  const put = (r, c, h) => { grid.ink[r * cols + c] = 1; grid.inkY[r * cols + c] = r * 10 + 5; grid.inkH[r * cols + c] = h; };
  for (const c of [1, 2, 6]) put(5, c, 8);
  for (let c = 3; c < 6; c++) put(5, c, 1);
  for (let c = 10; c < 18; c++) put(5, c, 1);
  const look = { display: { x: 0, y: 0, width: 300, height: 120 }, image: { width: 300, height: 120 }, grid };
  assert.deepEqual(blanksOf(look).map((b) => [b.x0, b.x1]), [[100, 180]]);
});
