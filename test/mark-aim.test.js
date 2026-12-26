// Marks where the planner meant them (src/point/aim.js, picture.js, motion.js, snap-marks.js, place-note.js): the item
// forms a live planner writes, coordinates read from a window's picture, a page that scrolled meanwhile, and words that
// go beside their mark instead of over the page. All pages here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { forgetLook, readLook } from "../src/point/look.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { markScreen } from "../src/point/mark.js";
import { fitToAreas } from "../src/point/place.js";
import { wrapLines } from "../src/point/place-note.js";
import { textWidth } from "../src/point/board.js";

// A 1600x900 picture of an 800x450 display. A window at x 200-1400, y 60-840 (picture pixels) shows printed rows every
// 60 px, each row of its own length and pattern; `scroll` moves them up, `dx` moves the window right.
function screen({ scroll = 0, dx = 0, dense = false } = {}) {
  const width = 1600, height = 900, data = Buffer.alloc(width * height * 4, 255), set = (x, y, v) => { const i = (y * width + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) set(x, y, x >= 200 + dx && x < 1400 + dx && y >= 60 && y < 840 ? 250 : 150);
  for (let n = 0; n < 40; n++) {
    const top = 100 + n * (dense ? 24 : 60) - scroll, len = dense ? 1100 : 300 + ((n * 137) % 500);
    for (let y = top; y < top + 18; y++) if (y >= 70 && y < 830) for (let x = 240; x < 240 + len; x++) if ((x * (3 + (n % 5)) + y * (1 + (n % 3))) % 11 < 4) set(x + dx, y, 20);
  }
  return { width, height, data };
}
const row = (n, scroll = 0, dx = 0) => ({ x: 240 + dx, y: 100 + n * 60 - scroll, w: 300 + ((n * 137) % 500), h: 18 });
const take = (o = {}) => async () => ({ display: { x: 0, y: 0, width: 800, height: 450 }, dpi: 1, window: { id: 5, pid: 9, owner: "Chat", title: "", x: 100 + (o.dx ?? 0) / 2, y: 30, width: 600, height: 390 }, png: encodePng(screen(o)) });
const words = (rows) => async () => rows.map(([text, b]) => ({ text, tokens: [[text, b.x, b.y, b.w, b.h]] }));
const look = async (o, rows = []) => { const { look: l } = await readLook({ take: take(o), ocr: words(rows) }); l.words(); return l; };
const draw = async (items, o = {}) => {
  const events = [], state = { refused: 0, fixes: 0 };
  const r = await markScreen({ args: { items, ...o.args }, emit: (e) => events.push(e), take: take(o.now), picture: o.picture, state });
  return { text: r.text ?? r, image: r.image, board: events[0]?.board, state, events };
};
const near = (a, b, t = 6) => Math.abs(a - b) <= t;

test("the item forms a live planner writes become items; what cannot is named", () => {
  const { items, problems } = tidyItems({ items: [
    { type: "rect", from: [805, 1140], to: [1168, 1173], label: "用量说明" }, { shape: "underline", x: 787, y: 529, w: 200 }, { shape: "box", x: "10", y: 20, w: 30, h: 40 },
    { from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }, { type: "rect", x: 100, y: 100, w: -40, h: 20 }, { type: "arrow", x: 50, y: 60 },
  ] });
  assert.deepEqual(problems, []);
  assert.deepEqual([items[0].x, items[0].y, items[0].w, items[0].h], [805, 1140, 363, 33]);
  assert.deepEqual([items[1].type, items[1].from, items[1].to], ["underline", [787, 529], [987, 529]]);
  assert.deepEqual([items[2].type, items[2].x], ["rect", 10]);
  assert.equal(items[3].type, "line");
  assert.equal(items[4].x, 60);
  assert.deepEqual(items[5].to, [50, 60]);
  assert.deepEqual([items[6].type, items[6].text, items[6].beside], ["text", "用量说明", 0], "a box's label is drawn as words beside it");
  assert.equal(tidyItems({ label: "分析", items: [{ type: "rect", x: 1, y: 1, w: 9, h: 9 }] }).items[1].text, "分析");
  assert.match(tidyItems({ items: [{ type: "blob", x: 1, y: 1 }, { type: "rect", x: 1, y: 1, w: 9, h: 9 }] }).problems[0], /item 1: unknown type "blob"/);
});

test("a call with an item that cannot be drawn goes back whole: nothing is drawn", async () => {
  forgetLook();
  const picture = { kind: "look", look: await look() };
  const { text, events, state } = await draw([{ type: "blob" }, { type: "rect", x: 300, y: 300, w: 200, h: 60 }], { picture });
  assert.match(text, /^error: nothing was drawn/);
  assert.equal(events.length, 0);
  assert.equal(state.last.drawn, false);
});

test("coordinates read from a window's picture land on that window", async () => {
  // The planner saw the window at twice its points: 1200x780 pixels for 600x390 points at (100, 30).
  const l = await look(), b = row(4), at = { x: b.x - 200, y: b.y - 60 };
  const picture = { kind: "window", app: "chat", width: 1200, height: 780, frame: { x: 100, y: 30, width: 600, height: 390 }, norm: false, look: l };
  const { board } = await draw([{ type: "rect", x: at.x - 10, y: at.y - 8, w: b.w + 20, h: b.h + 16 }], { picture });
  const [x0, y0] = board.paths[0].pts[0], [x1, y1] = board.paths[0].pts[2];
  assert.ok(near(x0, b.x / 2 - 5) && near(y0, b.y / 2 - 4) && near(x1, (b.x + b.w) / 2 + 5) && near(y1, (b.y + b.h) / 2 + 4), JSON.stringify([x0, y0, x1, y1]));
});

test("a page that scrolled, or a window that moved, takes its marks along", async () => {
  const b = row(6), item = { type: "rect", x: b.x - 10, y: b.y - 8, w: b.w + 20, h: b.h + 16 };
  for (const now of [{ scroll: 130 }, { dx: 80 }]) {
    const { board } = await draw([item], { picture: { kind: "look", look: await look() }, now }), t = row(6, now.scroll, now.dx);
    assert.ok(near(board.paths[0].pts[0][1], t.y / 2 - 4) && near(board.paths[0].pts[0][0], t.x / 2 - 5), JSON.stringify([now, board.paths[0].pts[0]]));
  }
});

test("another page under the marks sends them back with a new picture", async () => {
  const picture = { kind: "look", look: await look() };
  const { text, image, events } = await draw([{ type: "rect", x: 240, y: 330, w: 300, h: 40 }], { picture, now: { dense: true } });
  assert.match(text, /^error: the screen changed/);
  assert.ok(image?.length > 0);
  assert.equal(events.length, 0);
});

test("a run that has seen no picture draws nothing from guessed coordinates, but finds printed words", async () => {
  const guess = await draw([{ type: "underline", x: 787, y: 529 }], { picture: null });
  assert.match(guess.text, /you have not seen the screen/);
  assert.ok(guess.image);
});

test("a box and an arrow with text go to where the words are printed", async () => {
  const b = row(5), picture = { kind: "look", look: await look({}, [["记得带雨伞", b], ["别的内容", row(2)]]) };
  const { board } = await draw([{ type: "rect", text: "记得带雨伞", x: 900, y: 700, w: 50, h: 20 }, { type: "arrow", text: "记得带雨伞", from: [1200, 700] }], { picture });
  const box = board.paths.find((p) => p.item === 0).pts;
  assert.ok(box[0][0] < b.x / 2 && box[2][0] > (b.x + b.w) / 2 && box[0][1] < b.y / 2 && box[2][1] > (b.y + b.h) / 2, "the box holds the words");
  const tip = board.paths.find((p) => p.item === 1).pts.at(-1);
  assert.ok(tip[0] >= b.x / 2 && tip[0] <= (b.x + b.w) / 2 + 8 && near(tip[1], (b.y + b.h) / 2, 8), JSON.stringify(tip));
});

test("words copied from the page are the words to mark, not a second copy over them", async () => {
  const b = row(5), picture = { kind: "look", look: await look({}, [["周六早上七点集合", b], ["别的内容", row(2)]]) };
  const at = { x: b.x - 10, y: b.y + 20 };
  const { board } = await draw([{ ...at, text: "周六早上七点集合" }, { type: "text", x: 900, y: 420, text: "说明：要早起" }], { picture });
  const box = board.paths.find((p) => p.item === 0).pts;
  assert.ok(box[0][0] < b.x / 2 && box[2][0] > (b.x + b.w) / 2 && box[0][1] < b.y / 2 && box[2][1] > (b.y + b.h) / 2, "the box holds the words");
  assert.deepEqual(board.texts.map((t) => t.item), [1]);
  const under = await draw([{ ...at, text: "周六早上七点集合" }], { picture, args: { shape: "underline" } });
  assert.ok(under.board.paths[0].pts.every((p) => p[1] >= (b.y + b.h) / 2) && !under.board.texts.length, "an underline when the call names one");
  // The same words far from the print, or words that only resemble it, are written.
  const far = await draw([{ type: "text", x: 900, y: 750, text: "周六早上七点集合" }, { type: "text", x: 900, y: 640, text: "周六早上八点集合" }], { picture });
  assert.equal(far.board.texts.length, 2);
});

test("a long analysis is broken into lines in free space, off the print and off its box", async () => {
  const b = row(3), picture = { kind: "look", look: await look({}, [["一行内容", b]]) };
  const note = "这条消息说的是时间改了，地点没有变，所以只需要重新确认出门的时间，其他安排都可以照旧";
  const { text, board } = await draw([{ type: "rect", text: "一行内容" }, { type: "text", text: note, size: 28 }], { picture });
  assert.doesNotMatch(text, /covers print|Fix now/);
  const t = board.texts[0], box = board.paths[0].pts;
  assert.equal(t.lines.join(""), note);
  const w = Math.max(...t.lines.map((l) => textWidth(l, t.size))), h = t.lines.length * t.size * 1.3;
  assert.ok(t.x + w <= 700 && t.x >= 100, "inside the window");
  assert.ok(t.x > box[2][0] || t.x + w < box[0][0] || t.y > box[2][1] || t.y + h < box[0][1], "off the box");
});

test("a page with no free space says the words are not readable instead of ok", async () => {
  const l = await look({ dense: true });
  l.grid.ink.fill(1); l.empty = [];
  const { text, state } = await draw([{ type: "text", x: 300, y: 300, text: "放不下的一段分析", size: 28 }], { picture: { kind: "look", look: l }, now: { dense: true } });
  assert.match(text, /covers print/);
  assert.ok(state.last.left.length > 0);
});

test("wrapping keeps Latin words whole and closing marks off a line's start", () => {
  const lines = wrapLines(["Check every joint by hand，然后记下来，再粘。"], 10, 100);
  assert.ok(lines.length > 1 && lines.every((l) => !/^[，。]/.test(l)));
  assert.match(lines.join(" "), /every joint/);
});

test("lines too wide for the room are joined to sentences before they are broken again", () => {
  const lines = ["分析：", "这句话强调了涂新胶水前", "必须把旧胶水清理干净。", "1. 先刮", "2. 再涂"], out = wrapLines(lines, 16, 16 * 8);
  assert.deepEqual([out[0], ...out.slice(-2)], ["分析：", "1. 先刮", "2. 再涂"]);
  assert.equal(out.slice(1, -2).join(""), "这句话强调了涂新胶水前必须把旧胶水清理干净。");
  assert.ok(out.slice(1, -3).every((l) => [...l].length >= 7), JSON.stringify(out));
  assert.deepEqual(wrapLines(lines, 16, 400), lines, "lines that fit stay as they were written");
  assert.equal(wrapLines(["old glue keeps the new", "glue from holding"], 16, 120).join(" "), "old glue keeps the new glue from holding");
});

test("the pen's strokes given to an item are drawn, not sent back", () => {
  const box = [[179, 252], [441, 252], [441, 292], [179, 292], [179, 252]], one = (raw) => { const r = tidyItems({ items: [raw] }); assert.deepEqual(r.problems, []); return r.items; };
  assert.deepEqual(one({ strokes: [box], color: "red" }), [{ type: "polyline", points: box, color: "red" }]);
  assert.deepEqual(one({ strokes: box.map(([x, y]) => ({ x, y })) })[0].points, box, "one stroke not wrapped in a list");
  const sides = one({ strokes: [[box[0], box[1]], [box[1], box[2]], [box[2], box[3]], [box[3], box[4]]], type: "polyline" });
  assert.deepEqual(sides.map((it) => [it.type, it.x, it.y, it.w, it.h]), [["rect", 179, 252, 262, 40]]);
  const line = one({ x: 211, y: 213, type: "freehand", shape: "underline", strokes: [[[211, 213], [361, 213]]] })[0];
  assert.deepEqual([line.type, line.from, line.to], ["underline", [211, 213], [361, 213]]);
  assert.equal(tidyItems({ items: [{ strokes: [] }] }).problems.length, 1, "strokes with nothing in them are still named");
});

test("a width past a pen's is the thing's own: the frame keeps the usual line", () => {
  const one = (raw) => tidyItems({ items: [raw] }).items[0];
  const both = one({ type: "rect", x: 205, y: 232, w: 187, h: 68, width: 187 }), only = one({ type: "rect", x: 205, y: 232, width: 187, h: 68 });
  for (const it of [both, only]) assert.deepEqual([it.w, it.h, it.width], [187, 68, undefined]);
  assert.deepEqual(one({ type: "underline", x: 60, y: 90, width: 200 }).to, [260, 90]);
  assert.equal(one({ type: "rect", x: 205, y: 232, w: 187, h: 68, width: 4 }).width, 4, "a pen's width stands");
});

test("a short note for a mark is not set smaller where its area ends: it is placed by the mark", () => {
  const l = { display: { x: 0, y: 0, width: 1280 }, image: { width: 1280 }, empty: [{ x: 0, y: 0, w: 1280, h: 720 }] }, text = (o) => ({ item: 0, x: 1190, y: 100, size: 20, lines: ["这里要注意"], ...o }), box = () => ({ item: 0, kind: "text", x: 1190, y: 100, w: 100, h: 26 });
  const plainText = text(), note = text({ note: true });
  fitToAreas(l, [plainText], [box()]);
  assert.ok(plainText.size < 20);
  assert.deepEqual(fitToAreas(l, [note], [box()]).over, [1]);
  assert.equal(note.size, 20);
});

test("a label that only says how a thing is marked is not written on the page", () => {
  const of = (label) => tidyItems({ items: [{ type: "rect", x: 1, y: 2, w: 30, h: 20, label }, { type: "underline", text: "abc", label }] }).items;
  assert.deepEqual(of("标注").map((it) => it.label ?? it.type), ["rect", "underline"]);
  assert.equal(of("标注的重点").filter((it) => it.type === "text").length, 1);
});

test("a note that comes without words gets the user's own, or goes back", () => {
  const items = [{ type: "text", x: 598, y: 220 }], of = (said, o = {}) => tidyItems({ items: [{ ...items[0], ...o }] }, { said });
  assert.equal(of("在屏幕上给那句话旁边标注几个字，这里要注意。").items[0].text, "这里要注意");
  assert.equal(of("", { label: "note this" }).items[0].text, "note this");
  assert.equal(of("", { text: 42 }).items[0].text, 42);
  assert.match(of("把答案写在屏幕上", { text: " " }).problems[0], /item 1 \(text\) has no text/);
});

test("the call's label is written when words were asked for, not when only a mark was", () => {
  const of = (said) => tidyItems({ items: [{ type: "arrow", from: [1, 2], to: [30, 40] }], label: "指向消息的箭头" }, { said }).items.filter((it) => it.type === "text").length;
  for (const said of ["在屏幕上画个箭头，指向那条消息。", "在屏幕上给第二行代码下面画一条线。", "把标题框出来", "underline the title"]) assert.equal(of(said), 0, said);
  for (const said of ["在屏幕上标注几个字", "画一条线，旁边写点这里", "标注一下重点", "circle it and add a note", ""]) assert.equal(of(said), 1, said);
});

test("a stroke of three points along one row is a line; a bent or returning one is not", () => {
  const of = (points) => tidyItems({ items: [{ type: "polyline", points }] }).items[0];
  assert.deepEqual([of([[10, 50], [40, 51], [90, 50]]).type, of([[10, 50], [40, 51], [90, 50]]).to], ["line", [90, 50]]);
  assert.equal(of([[10, 50], [40, 80], [90, 50]]).type, "polyline");
  assert.equal(of([[10, 50], [90, 50], [40, 50]]).type, "polyline");
});
