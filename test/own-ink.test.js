// What a run drew itself is on its next picture of the screen (src/point/own-ink.js): it is no print of the page, and it
// hides no page. Print that a drawing really covers is still named, and a page that scrolled is still found out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { markGap } from "../src/point/mark-run.js";
import { markState } from "../src/point/mark-state.js";
import { marksOf, noteShown, withoutOwnInk } from "../src/point/own-ink.js";

const W = 1600, H = 900, display = { x: 0, y: 0, width: 800, height: 450 };
// A 1600x900 picture of an 800x450 display, a white page with `rows` printed lines on the left; board: what is drawn on it.
function picture({ rows = 6, scroll = 0, board = null, x0 = 60 } = {}) {
  const data = Buffer.alloc(W * H * 4, 255), dot = (x, y) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; data[i] = 10; data[i + 1] = data[i + 2] = 60; };
  for (let n = 0; n < rows; n++) for (let y = 0; y < 18; y++) for (let x = 0; x < 200 + ((n * 137) % 160); x++) if ((x * (3 + (n % 5)) + y * (1 + (n % 3))) % 11 < 4) dot(x0 + x, 80 + n * 60 - scroll + y);
  for (const p of board?.paths ?? []) for (let i = 1; i < p.pts.length; i++) {
    const [a, b] = [p.pts[i - 1], p.pts[i]], n = Math.ceil(2 * Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))) + 1;
    for (let k = 0; k <= n; k++) for (let d = -2; d <= 2; d++) for (let e = -2; e <= 2; e++) dot(2 * (a[0] + ((b[0] - a[0]) * k) / n) + d, 2 * (a[1] + ((b[1] - a[1]) * k) / n) + e);
  }
  for (const t of board?.texts ?? []) t.lines.forEach((l, i) => { for (let y = 0; y < t.size * 1.6; y++) for (let x = 0; x < l.length * t.size; x++) if ((x * 3 + y) % 11 < 4) dot(2 * t.x + x, 2 * (t.y + i * t.size * 1.3) + y + 6); });
  return encodePng({ width: W, height: H, data });
}
const words = (list) => async () => list.map(([text, x, y, w, h]) => ({ text, tokens: [[text, x, y, w, h]] }));

// A run whose screen shows what it last drew; draw(items) is one mark_screen call.
async function session({ page = {}, said = "在屏幕上画一条曲线", ocr } = {}) {
  let board = null, now = page;
  const run = { said: [said], saidMessages: () => [{ role: "user", content: said }], context: {} }, state = Object.assign(markState(run), { said });
  const take = async () => ({ display, dpi: 1, window: { id: 5, pid: 9, x: 0, y: 0, width: 800, height: 450 }, png: picture({ ...now, board }) });
  const see = async () => { const { look } = await readLook({ take, ocr }); look.words(); await look.ocr; return look; };
  let seen = { kind: "look", look: await see() };
  return { state, see, scroll: (n) => { now = { ...page, scroll: n }; }, gap: () => markGap(run, "已经画好了。"),
    look: async () => { seen = { kind: "look", look: await see() }; },
    draw: async (items, o = {}) => { const r = await markScreen({ args: { items, ...o }, emit: (e) => { if (e.board) { board = e.board; state.drawn++; state.board = true; state.strokes++; state.texts++; } }, take, picture: seen, state }); return String(r.text ?? r); } };
}
const curve = Array.from({ length: 21 }, (_, i) => [700 + i * 30, 780 - 6.4 * (i - 10) ** 2]);
const figure = (label = [1300, 420]) => [{ type: "polyline", points: curve, color: "blue" }, { type: "text", text: "f(x)", x: label[0], y: label[1], color: "blue" }];

test("the same figure sent again is neither a changed screen nor over print", async () => {
  const s = await session();
  assert.match(await s.draw(figure()), /^ok/);
  assert.match(await s.draw(figure(), { clear: true }), /^ok/, "read from the first picture, the drawing is on the screen now");
  await s.look();
  // The label now stands where the curve ran before.
  const text = await s.draw([{ type: "polyline", points: curve.map(([x, y]) => [x - 60, y]), color: "blue" }, { type: "text", text: "f(x)", x: 1262, y: 330, color: "blue" }], { clear: true });
  assert.match(text, /^ok/);
  assert.doesNotMatch(text, /covers print/);
  assert.equal(s.gap(), null);
});

test("print under a drawing stays print, and the look finds the empty places again", async () => {
  const clean = (await session()).see, a = await clean();
  const board = { paths: [{ pts: [[300, 40], [600, 400]], width: 3 }], texts: [{ x: 30, y: 40, lines: ["压住原文了"], size: 14 }] }, state = {};
  noteShown(state, a, board, false);
  const { look: b } = await readLook({ take: async () => ({ display, dpi: 1, window: { id: 5, pid: 9, x: 0, y: 0, width: 800, height: 450 }, png: picture({ board }) }) });
  assert.notDeepEqual([...b.grid.ink], [...a.grid.ink]);
  withoutOwnInk(b, state.shown);
  assert.deepEqual([...b.grid.ink], [...a.grid.ink], "the page as it was, its printed lines too");
  assert.deepEqual(b.empty, a.empty);
});

test("a page that scrolled under a drawing is still found out", async () => {
  const s = await session({ page: { rows: 14 } });
  assert.match(await s.draw(figure()), /^ok/);
  s.scroll(700);
  assert.match(await s.draw([{ type: "rect", x: 50, y: 70, w: 300, h: 40 }], { clear: true }), /^error: (the screen changed|item 1 \(rect\) would be off the screen)/);
});

test("its own words on the screen are not read as the page's; printed ones are", async () => {
  const s = await session({ ocr: words([["题目", 60, 80, 200, 18], ["f(x)", 1300, 430, 60, 24]]) });
  await s.draw(figure());
  const look = await s.see();
  look.at = Date.now() + 1;
  withoutOwnInk(look, s.state.shown);
  assert.deepEqual((await look.ocr).map((l) => l.text), ["题目"]);
});

test("a redraw that is sent back leaves a good drawing done; one that asked for more does not", async () => {
  const s = await session();
  await s.draw(figure());
  assert.match(await s.draw([{ type: "blob" }, figure()[1]], { clear: true }), /nothing was drawn/);
  assert.equal(s.gap(), null, "the first figure is still on the screen, and right");
  const more = await session();
  await more.draw(figure());
  assert.match(await more.draw([...figure(), { type: "blob" }], { clear: true }), /nothing was drawn/);
  assert.match(more.gap(), /not right yet/);
});

test("a long slanted stroke hides only where it runs", () => {
  const look = { display, image: { width: W, height: H } }, at = marksOf(look, { paths: [{ pts: [[0, 0], [400, 400]], width: 2 }] });
  assert.ok(at.length > 20);
  assert.ok(!at.some((b) => b.x0 < 700 && b.x1 > 700 && b.y0 < 100 && b.y1 > 100));
});
