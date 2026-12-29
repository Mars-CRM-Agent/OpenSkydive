// Marks the program can tell are not what was asked, though the run would have said done: a function drawn as screen
// places, an arrow sent to another line by its own number, a note or a mark left on another app's window, an underline drawn upright, a ring
// where a line under it was asked for, and a label alone where a box was asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asksFunction } from "../src/point/formula.js";
import { handGraph } from "../src/point/board-axes.js";
import { quotedItems } from "../src/point/quoted.js";
import { lineNumberOf, numberedLine } from "../src/point/numbered.js";
import { otherWindows } from "../src/point/own-windows.js";
import { offPageNotes, uprightUnderlines } from "../src/point/off-page.js";
import { guardMarks } from "../src/point/mark-run.js";

test("a function named in words is a function, and a mark on printed words is not", () => {
  for (const s of ["画一个 y 等于 x 平方的图像给我看。", "画一个 y=x² 的图像", "你画一个函数给我", "画一下 sin x 的图像", "画出 x 的平方的图像", "画对数曲线", "draw y = x^2"]) assert.equal(asksFunction(s), true, s);
  for (const s of ["给这句话下面画一条线", "画个箭头指向第二行", "给 log.info 那行画个框", "把第二个数平方一下写在旁边", "在 x 轴上标出 2", "画出小球的抛物线轨迹"]) assert.equal(asksFunction(s), false, s);
});

test("y = x² asked in words and drawn as screen places goes back for the graph", () => {
  const curve = { type: "polyline", points: Array.from({ length: 12 }, (_, k) => [380 + 50 * k, 700 - 200 * Math.sin(k / 4)]) };
  assert.match(handGraph([curve, { type: "arrow", from: [381, 833], to: [719, 495], text: "y = x^{2}" }], "画一个 y 等于 x 平方的图像给我看。"), /graph item/);
  assert.equal(handGraph([curve], "给这句话下面画一条线"), "");
});

test("the number of the line asked for, on its mark, is no words to find", () => {
  assert.deepEqual(["2", "第二行", "line 2", "42", "第2行代码"].map(lineNumberOf), [2, 2, 2, 42, null]);
  const [arrow] = quotedItems([{ type: "arrow", from: [130, 55], to: [114, 55], text: "2" }], { said: "在屏幕上画个箭头，指向第二行代码。", lines: [] });
  assert.equal(arrow.text, undefined);
  const [kept] = quotedItems([{ type: "arrow", from: [130, 55], to: [114, 55], text: "42" }], { said: "在屏幕上画个箭头，指向第二行代码。", lines: [] });
  assert.equal(kept.text, "42");
});

test("other apps' windows count only from a list that says which is in front, while the page is", () => {
  const page = { id: 1, x: 0, y: 0, width: 800, height: 600 }, word = { id: 2, owner: "WINWORD", x: 300, y: 300, width: 1500, height: 900, shows: true, cloak: 0 };
  assert.deepEqual(otherWindows([{ ...page, fg: true, shows: true }, word, { ...word, id: 3, shows: false }, { ...word, id: 4, owner: "OpenSkydive" }], page), [{ x: 300, y: 300, width: 1500, height: 900 }]);
  assert.deepEqual(otherWindows([{ ...page, fg: false, shows: true }, word], page), []);
  assert.deepEqual(otherWindows([{ ...page }, { ...word, shows: undefined }], page), [], "a macOS list says neither");
});

test("a note or a mark wholly off the page, on another app's window, is named; one on the page or on the desktop is not", () => {
  const look = { window: { id: 1, x: 0, y: 0, width: 800, height: 600 }, others: [{ x: 300, y: 300, width: 1500, height: 900 }] };
  const ring = { item: 0, pts: [[100, 100], [140, 140]] }, text = (item, x, y) => ({ item, x, y, size: 16, lines: ["分析：这是一个气球"] });
  const items = [{ type: "circle" }, { type: "text", note: true }];
  assert.deepEqual(offPageNotes(look, [ring], [text(1, 1600, 400)], items), ["item 2 (text) is in the wrong place: it is off the page, on another app's window"]);
  assert.deepEqual(offPageNotes(look, [ring], [text(1, 200, 400)], items), [], "on the page");
  assert.deepEqual(offPageNotes(look, [ring], [text(1, 1900, 100)], items), [], "on the desktop");
  assert.deepEqual(offPageNotes(look, [{ item: 0, pts: [[911, 688], [1001, 688]] }], [], [{ type: "line" }]), ["item 1 (line) is in the wrong place: it is off the page, on another app's window"]);
  assert.deepEqual(offPageNotes({ ...look, others: [] }, [ring], [text(1, 1600, 400)], items), [], "a list that cannot tell");
});

test("a ring or a box where a line under the thing was asked for is that line", () => {
  const said = "在屏幕上给图里的红色气球下面画一条线。";
  assert.deepEqual(quotedItems([{ type: "circle", x: 220, y: 200, r: 40 }], { said, lines: [] }), [{ type: "underline", from: [180, 240], to: [260, 240] }]);
  assert.deepEqual(quotedItems([{ type: "rect", x: 200, y: 150, w: 50, h: 100 }], { said, lines: [] }), [{ type: "underline", from: [200, 250], to: [250, 250] }]);
});

test("a label alone on its plate is no mark where a box was asked for", async () => {
  const said = ["把图里的红色气球框出来"], run = { said, context: {}, saidMessages: () => said.map((content) => ({ role: "user", content })), events: [], verifier: { review: async () => null } };
  run.emit = (e) => run.events.push(e);
  guardMarks(run);
  run.emit({ type: "mark", shape: "board", clear: true, board: { id: "b", paths: [{ item: 0, fill: true, closed: true, pts: [] }], texts: [{ item: 0, lines: ["balloon"] }] } });
  assert.match((await run.verifier.review([], null, "已框出。")).push, /only words are drawn/);
  run.emit({ type: "mark", shape: "board", clear: true, board: { id: "b", paths: [{ item: 0, pts: [] }, { item: 1, fill: true, closed: true, pts: [] }], texts: [{ item: 1, lines: ["balloon"] }] } });
  assert.equal(await run.verifier.review([], null, "已框出。"), null);
});

test("three line numbers evenly apart are enough to find line 2, and uneven ones are not", () => {
  const L = (tokens) => ({ tokens }), code = [L([["const", 64, 48, 38, 9]]), L([["if", 65, 69, 15, 10], ["(total", 88, 69, 45, 13]]), L([["keep", 88, 91, 30, 13]]), L([["for", 64, 113, 23, 10]])];
  const read = [L([["3", 38, 92, 6, 9]]), L([["4", 38, 114, 7, 9]]), L([["5", 38, 136, 6, 9]])];
  assert.deepEqual(numberedLine("在屏幕上画个箭头，指向第二行代码。", [...read, ...code]), { x: 65, y: 69, w: 68, h: 13 });
  assert.equal(numberedLine("指向第九行", [...read, ...code]), null, "too far past the numbers read");
  assert.equal(numberedLine("指向第二行", [read[0], read[1], L([["5", 38, 190, 6, 9]]), ...code]), null, "uneven");
});

test("an underline still drawn upright is named; one drawn level, or a line where no underline was asked for, is not", () => {
  const said = "在屏幕上给图里的红色气球下面画一条线。", up = { item: 0, pts: [[594, 399], [594, 439]] };
  assert.match(uprightUnderlines([up], [{ type: "line" }], said).join(), /runs up and down/);
  assert.match(uprightUnderlines([{ ...up, underline: true }], [{ type: "underline" }], "").join(), /runs up and down/);
  assert.deepEqual(uprightUnderlines([{ item: 0, underline: true, pts: [[560, 440], [620, 440]] }], [{ type: "underline" }], said), []);
  assert.deepEqual(uprightUnderlines([up], [{ type: "line" }], "画个箭头指向气球"), []);
});
