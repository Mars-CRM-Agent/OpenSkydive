// The space a planner writes places in (src/point/mark-state.js gridOf) and where an arrow goes (src/point/arrow-tail.js).
// A live session answers on a 0-1000 grid whatever it is told; read as pixels, its marks landed too far left and up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { arrowTo } from "../src/point/arrow-tail.js";
import { spaceOf } from "../src/point/board.js";
import { lookText, readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { gridOf } from "../src/point/mark-state.js";
import { fromWindow, tailsIn } from "../src/point/picture.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { encodePng } from "../src/executor/native/png.js";

const png = encodePng({ width: 1600, height: 1000, data: Buffer.alloc(1600 * 1000 * 4, 255) });
const take = async () => ({ display: { x: 0, y: 0, width: 1600, height: 1000 }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: 1600, height: 1000 }, png });
const LINE = { x: 320, y: 400, w: 480, h: 20 };
const ocr = async () => [{ text: "the shop opens at nine", tokens: [["the shop opens at nine", LINE.x, LINE.y, LINE.w, LINE.h]] }];
const draw = async (items, norm, args = {}) => {
  const events = [], { look } = await readLook({ take, ocr, norm }); look.words();
  await markScreen({ args: { items, ...args }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm, state: { refused: 0, fixes: 0 } });
  return events[0]?.board;
};

test("a live session's planner is on the grid, a hosted one as its account says, others in pixels", () => {
  const live = new RealtimeBrain({ name: "live", model: "m", realtime: "mars-live", baseUrl: "wss://x" });
  assert.equal(gridOf({ brain: live, shots: { norm: false } }), "live");
  assert.equal(gridOf({ brain: {}, shots: { norm: true } }), true);
  assert.equal(gridOf({ brain: {}, shots: { norm: false } }), false);
});

test("a live session's box lands on the grid's place, and its letters keep their size", async () => {
  const board = await draw([{ type: "rect", x: 500, y: 600, w: 100, h: 100 }, { type: "text", text: "note", x: 500, y: 750, size: 18 }], "live");
  const xs = board.paths[0].pts.map((p) => p[0]), ys = board.paths[0].pts.map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(Math.round), [800, 960, 600, 700]);
  assert.equal(board.texts[0].size, 18);
  assert.equal(spaceOf({ display: { x: 0, y: 0, width: 1600 }, image: { width: 1600, height: 1000 } }, { norm: true }).nt, 1.6, "a hosted planner's sizes stay as they were");
});

test("the picture tells its space, and a window's picture is read in it", async () => {
  const { look } = await readLook({ take, ocr, norm: "live" });
  assert.match(lookText(look), /0-1000 grid .* w, h and r are on that grid too, only size and the unit of axes are in pixels/);
  const pic = { norm: "live", width: 1200, height: 800, frame: { x: 100, y: 100, width: 600, height: 400 } };
  const [it] = fromWindow([{ type: "text", x: 500, y: 500, size: 16, text: "a" }], pic, { ...look, norm: false });
  assert.deepEqual([it.x, it.y, it.size], [400, 300, 8]);
});

test("an arrow given as points or as a plain line is an arrow", () => {
  assert.deepEqual(tidyItems({ items: [{ type: "arrow", points: [[10, 10], [60, 20]] }] }).items[0], { type: "arrow", from: [10, 10], to: [60, 20] });
  assert.equal(tidyItems({ items: [{ type: "line", from: [1, 1], to: [90, 90] }] }, { said: "画个箭头指向标题" }).items[0].type, "arrow");
  assert.equal(tidyItems({ items: [{ type: "line", from: [1, 1], to: [90, 90] }] }, { said: "画一条线" }).items[0].type, "line");
  const drawn = [{ type: "line", from: [60, 131], to: [30, 131], text: "the shop" }, { type: "line", from: [30, 131], to: [40, 126] }, { type: "line", from: [30, 131], to: [40, 136] }];
  assert.deepEqual(tidyItems({ items: drawn }, { said: "画个箭头，指向第二行" }).items, [{ type: "arrow", from: [60, 131], to: [30, 131], text: "the shop" }], "an arrow drawn by hand");
  assert.equal(tidyItems({ items: drawn }, { said: "画三条线" }).items.length, 3);
});

test("a line and an arrow's spot at its end are one arrow, and words that are not printed leave the spot as it is", async () => {
  const split = [{ type: "line", from: [365, 221], to: [201, 221] }, { type: "arrow", x: 201, y: 221, text: "arrow tip" }];
  const { items } = tidyItems({ items: split, label: "look here" }, { said: "画个箭头指向标题，写上 look here" });
  assert.deepEqual([items.length, items[0].type, items[0].from, items[0].to, items[1].beside], [2, "arrow", [365, 221], [201, 221], 0]);
  assert.equal(tidyItems({ items: [{ ...split[0], to: [260, 400] }, split[1]] }, { said: "画条线，再画个箭头" }).items.length, 2, "a line somewhere else stays");
  const plain = await draw([{ type: "arrow", from: [280, 410], to: [200, 410] }], "live"), worded = await draw([{ type: "arrow", from: [280, 410], to: [200, 410], text: "arrow tip" }], "live");
  assert.deepEqual(worded.paths[0].pts, plain.paths[0].pts);
});

test("four strokes that are the sides of a box are one box", async () => {
  const sides = [[[35, 133], [341, 133]], [[341, 155], [341, 133]], [[341, 155], [35, 155]], [[35, 155], [35, 133]]].map(([from, to]) => ({ type: "underline", from, to, color: "red" }));
  const { items } = tidyItems({ items: [{ type: "text", text: "why", x: 400, y: 140 }, ...sides], label: "" });
  assert.deepEqual(items, [{ type: "text", text: "why", x: 400, y: 140 }, { type: "rect", color: "red", x: 35, y: 133, w: 306, h: 22 }]);
  assert.equal(tidyItems({ items: [...sides.slice(0, 3), { type: "line", from: [35, 155], to: [90, 90] }] }).items.length, 4, "four lines that are no box stay");
  const board = await draw(sides, "live");
  assert.equal(board.paths.length, 1);
});

test("an arrow drawn along the words it points at starts beside them, not on them", async () => {
  // Grid 280,410 -> 200,410: over the line, pointing at its start.
  const board = await draw([{ type: "arrow", from: [280, 410], to: [200, 410] }], "live"), pts = board.paths[0].pts, [tail, tip] = [pts[0], pts.at(-1)];
  assert.ok(tail[0] < LINE.x - 40, `tail ${tail}`);
  assert.ok(tip[0] <= LINE.x && LINE.x - tip[0] < 12 && tip[0] > tail[0], `tip ${tip}`);
});

test("an arrow keeps a good tail, leaves printed lines alone, and one to a picture is untouched", async () => {
  assert.deepEqual(arrowTo(LINE, { tail: [900, 300], print: [LINE] }).tail, [900, 300]);
  const above = { x: 0, y: 370, w: 1600, h: 20 }, a = arrowTo(LINE, { tail: [500, 340], print: [LINE, above], win: { x: 0, y: 0, w: 1600, h: 1000 } });
  assert.ok(a.tail[1] >= LINE.y, "not through the line above");
  const board = await draw([{ type: "arrow", from: [700, 700], to: [600, 600] }], "live");
  assert.deepEqual(board.paths[0].pts[0].map(Math.round), [1120, 700]);
});

test("a box round words at the screen's edge stays on the screen", async () => {
  const edge = async () => [{ text: "at the edge", tokens: [["at the edge", 6, 400, 200, 20]] }], { look } = await readLook({ take, ocr: edge, norm: "live" }), events = [], state = { refused: 0, fixes: 0 };
  look.words();
  const r = await markScreen({ args: { items: [{ type: "rect", text: "at the edge" }] }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state });
  assert.ok(Math.min(...events[0].board.paths[0].pts.map((p) => p[0])) >= 2);
  assert.doesNotMatch(r.text ?? r, /off the picture/);
});

test("an arrow given as one spot by the screen's edge is drawn, its tail turned into the screen", async () => {
  const look = { norm: "live", image: { width: 1600, height: 1000 } };
  assert.deepEqual(tailsIn([{ type: "arrow", from: [-40, 194], to: [30, 124] }], look)[0].from, [100, 194]);
  assert.deepEqual(tailsIn([{ type: "arrow", from: [600, 1040], to: [670, 970] }], look)[0].from, [600, 900]);
  const kept = [{ type: "arrow", from: [90, 90], to: [30, 30] }, { type: "arrow", from: [-9, 5], to: [-70, 5] }];
  assert.deepEqual(tailsIn(kept, look), kept, "a tail on the screen stays; an arrow to a place off the screen is sent back as before");
  const board = await draw([{ shape: "arrow", x: 30, y: 700 }], "live");
  assert.ok(board.paths[0].pts.every(([x, y]) => x >= 0 && x <= 1600 && y >= 0 && y <= 1000), JSON.stringify(board.paths[0].pts));
});

test("the call's label is not written beside words of its own", () => {
  const mark = { type: "underline", from: [1, 1], to: [90, 1] }, note = { type: "text", text: "cuts need care", x: 100, y: 100 };
  assert.equal(tidyItems({ label: "marked and explained", items: [mark, note] }).items.length, 2);
  assert.equal(tidyItems({ label: "cuts need care", items: [mark] }).items[1].text, "cuts need care");
});

test("a stroke given as two points, or as words with both ends, is a line", () => {
  assert.deepEqual(tidyItems({ items: [{ type: "polyline", points: [[1, 2], [90, 2]] }] }).items, [{ type: "line", from: [1, 2], to: [90, 2] }]);
  assert.equal(tidyItems({ items: [{ type: "polyline", points: [[1, 2], [90, 2], [90, 40]] }] }).items[0].type, "polyline");
  assert.equal(tidyItems({ items: [{ text: "the shop", from: [1, 2], to: [90, 2] }] }).items[0].type, "line");
});

const curve = { type: "polyline", on: "axes", points: Array.from({ length: 29 }, (_, i) => [-2.8 + i * 0.2, (-2.8 + i * 0.2) ** 2]) };
const graph = (o) => [{ type: "axes", x: 700, y: 700, unit: 40, xmin: -4, xmax: 4, ymin: -1, ymax: 8, ...o }, curve, { type: "text", on: "axes", x: 2.5, y: 6, text: "y = x^2" }];
// The same page with its line really printed.
const inked = Buffer.alloc(1600 * 1000 * 4, 255);
for (let y = LINE.y; y < LINE.y + LINE.h; y++) for (let x = LINE.x; x < LINE.x + LINE.w; x++) if ((x * 3 + y) % 11 < 5) inked.fill(20, (y * 1600 + x) * 4, (y * 1600 + x) * 4 + 3);
const printed = encodePng({ width: 1600, height: 1000, data: inked }), seen = async () => ({ ...(await take()), png: printed });
const ask = async (items, said) => {
  const events = [], state = { refused: 0, fixes: 0, said };
  const r = await markScreen({ args: { items }, emit: (e) => events.push(e), take: seen, picture: null, norm: "live", state });
  return { text: r.text ?? r, image: r.image, board: events[0]?.board };
};

test("the unit of axes is in pixels in a live session too", async () => {
  const width = (b) => { const xs = b.paths[0].pts.map((p) => p[0]); return Math.round(Math.max(...xs) - Math.min(...xs)); };
  const plane = (o) => [...graph(o), { type: "circle", on: "axes", x: 0, y: 3, r: 1 }]; // a figure in the plane keeps its axes; a graph alone is laid out from its data
  assert.equal(width(await draw(plane(), "live")), 320);
  assert.equal(width(await draw(plane({ unit: undefined }), "live")), 240, "30 pixels when it is left out");
  const { look } = await readLook({ take, ocr, norm: "live" }), pic = { norm: "live", width: 800, height: 500, frame: { x: 0, y: 0, width: 1600, height: 1000 } };
  assert.equal(fromWindow(graph(), pic, look)[0].unit, 80, "a window's picture, twice as small as the look");
});

test("a graph on its own is drawn at once where the window is free, and only there", async () => {
  const said = "在屏幕空白处画出函数 y 等于 x 平方的图像";
  assert.ok((await ask(graph(), said)).board);
  for (const at of [{ x: 300, y: 450 }, { x: 990 }, { y: 200 }]) {
    const { text, image, board } = await ask(graph(at), said);
    assert.ok(/have not seen the screen/.test(text) && image && !board, JSON.stringify(at));
  }
});

test("answers to questions the run has not read go back with the picture", async () => {
  const items = [{ q: "1", text: "C", x: 900, y: 332 }, { q: "2", text: "B", x: 900, y: 368 }];
  const { text, image, board } = await ask(items, "把这一页小练习的答案写在横线上");
  assert.ok(/questions you have not read/.test(text) && image && !board);
});

test("a place written into an answer's words is its place, and a point of the task stays in the words", () => {
  const one = (text, rest = {}) => tidyItems({ items: [{ type: "text", text, ...rest }] }).items[0];
  const { text, x, y } = one("42 \\n [screen top-left (176, 210)]");
  assert.deepEqual([text, x, y], ["42", 176, 210]);
  for (const t of ["42 @ x: 181, y: 203", "42 @ (181, 203)", "42 @181,203"]) { const it = one(t); assert.deepEqual([it.text, it.x, it.y], ["42", 181, 203], t); }
  assert.equal(one("42 @ x: 181, y: 203", { x: 180, y: 204 }).text, "42");
  assert.equal(one("mail me @ 5, or call").text, "mail me @ 5, or call");
  assert.equal(one("the vertex is (3, 4)").text, "the vertex is (3, 4)");
  assert.equal(one("[1, 2]").x, undefined);
  assert.deepEqual([one("42 [screen (176, 210)]", { x: 5, y: 6 }).x, one("42 [screen (176, 210)]", { x: 5, y: 6 }).y], [5, 6], "a place given as x and y wins");
});

test("a curve whose points are all one spot goes back instead of being left out", () => {
  const curve = (points) => tidyItems({ items: [{ type: "line", from: [470, 700], to: [694, 700] }, { type: "polyline", points }] }).problems;
  assert.match(curve([[470, 700], [470, 700]]).join(), /same spot/);
  assert.deepEqual(curve([[470, 700], [500, 640], [530, 700]]), []);
});
