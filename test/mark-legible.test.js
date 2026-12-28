// Marks read on the page they lie on: contrast, plates and casings (src/point/legible.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { inkGrid } from "../src/point/look.js";
import { makeLegible, readableSize, worst } from "../src/point/legible.js";
import { layNotes, tieNotes } from "../src/point/place-note.js";
import { bounds, textCorners } from "../src/point/board.js";
import { placementWarnings } from "../src/point/check.js";

const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
// A 400 x 300 picture on a 400 x 300 display, coloured by at(x, y) -> #RRGGBB.
function lookOf(at) {
  const width = 400, height = 300, data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = at(x, y), i = (y * width + x) * 4; for (let k = 0; k < 3; k++) data[i + k] = parseInt(c.slice(1 + 2 * k, 3 + 2 * k), 16); }
  return { display: { x: 0, y: 0, width, height }, image: { width, height }, dpi: 1, png: encodePng({ width, height, data }), grid: inkGrid({ width, height, data }) };
}
const line = (color = "#0A84FF", item = 0) => ({ pts: [[50, 200], [250, 200]], color, width: 2.6, item });
const words = (extra) => ({ x: 50, y: 50, lines: ["这句说的是时间改了"], color: "#0A84FF", size: 16, item: 1, ...extra });

test("on plain pages text reaches 4.5:1 and lines 3:1, and a box and its words keep one colour", () => {
  for (const page of ["#FFFFFF", "#F5F5F5", "#95EC69", "#1E1E1E", "#808080", "#3EB575"]) {
    const p = line(), t = words(), r = makeLegible(lookOf(() => page), [p], [t]);
    assert.ok(worst(t.color, [lum(page)]) >= 4.5, `text ${t.color} on ${page}`);
    assert.ok(worst(p.color, [lum(page)]) >= 3, `line ${p.color} on ${page}`);
    assert.equal(p.color, t.color, page);
    assert.deepEqual([r.casings.length, r.plates.length], [0, 0], `${page} needs neither plate nor casing`);
    assert.ok(p.width >= 3.4);
  }
});

test("a colour that already reads is left as it is", () => {
  const t = words({ color: "#1C1C1E" });
  makeLegible(lookOf(() => "#FFFFFF"), [], [t]);
  assert.equal(t.color, "#1C1C1E");
});

test("answers on their blanks keep one colour, whether the blank's line lies under them or not", () => {
  const over = words({ lines: ["42"], seated: true }), clear = words({ lines: ["27"], y: 120, item: 2, seated: true });
  makeLegible(lookOf((x, y) => (y >= 64 && y < 67 ? "#111111" : "#FFFFFF")), [], [over, clear]);
  assert.equal(over.color, clear.color);
  assert.ok(worst(over.color, [lum("#FFFFFF")]) >= 4.5 && over.color !== "#0A84FF" && parseInt(over.color.slice(5), 16) > 180, `still blue: ${over.color}`);
});

test("a pattern: a plate under the words, a casing round the line, both parts of an arrow in one tone", () => {
  const look = lookOf((x, y) => ((x >> 4) + (y >> 4)) % 2 ? "#3B7DD8" : "#F3D27A");
  const shaft = line(), head = { ...line(), pts: [[240, 195], [250, 200], [240, 205]] }, t = words();
  const r = makeLegible(look, [shaft, head], [t]);
  assert.equal(r.casings.length, 2);
  assert.equal(shaft.color, head.color);
  assert.equal(r.plates.length, 1);
  const b = bounds(r.plates[0].pts), w = bounds(textCorners(t));
  assert.ok(b.x < w.x && b.y < w.y && b.x + b.w > w.x + w.w && b.y + b.h > w.y + w.h, "the plate holds the words");
  assert.ok(worst(t.color, [lum(r.plates[0].fillColor)]) >= 4.5);
});

test("a line that crosses light letters on a dark page is not darkened by them", () => {
  const p = line();
  makeLegible(lookOf((x) => (x % 10 === 0 ? "#D4D4D4" : "#1E1E1E")), [p], []);
  assert.ok(lum(p.color) >= lum("#0A84FF"), p.color);
});

test("a page full of print: the note goes on a plate by its mark and off the marked words", () => {
  const look = lookOf((x, y) => (y % 10 < 6 && x % 4 < 2 ? "#222222" : "#FFFFFF"));
  const mark = { pts: [[50, 100], [200, 100], [200, 120], [50, 120], [50, 100]], color: "#0A84FF", width: 3, item: 0 };
  const t = words({ x: 60, y: 102, lines: ["这句说的是时间改了，地点没有变"] });
  const boxes = [{ item: 0, kind: "rect", x: 50, y: 100, w: 150, h: 20 }, { item: 1, kind: "text", ...bounds(textCorners(t)) }];
  const r = layNotes(look, [t], boxes, [mark], [{ type: "rect" }, { type: "text", beside: 0 }], { area: { x0: 0, y0: 0, x1: 400, y1: 300 } });
  assert.deepEqual(r, { placed: [2], stuck: [] });
  assert.equal(t.plate, true);
  const b = bounds(textCorners(t));
  assert.ok(b.y >= 120 || b.y + b.h <= 100 || b.x >= 200, `off the marked words: ${JSON.stringify(b)}`);
  assert.equal(makeLegible(look, [mark], [t]).plates.length, 1);
});

test("a small sentence grows to a readable size only where it has the room", () => {
  const long = "这句说的是时间改了，地点没有变，照旧", look = lookOf((x, y) => (y > 90 && y < 110 && x % 4 < 2 ? "#222222" : "#FFFFFF"));
  const free = words({ lines: [long], size: 12 }), tight = words({ y: 75, lines: [long], size: 12 });
  assert.deepEqual(readableSize(look, [free]), [1]);
  assert.equal(free.size, 16);
  assert.deepEqual(readableSize(look, [tight]), [], "it would run into the line below");
  assert.equal(tight.size, 12);
});

// A pattern from edge to edge of a 400 x 230 window; the only free place is the strip under it.
const strip = () => lookOf((x, y) => (y >= 230 ? "#FFFFFF" : ((x >> 2) + (y >> 2)) % 2 ? "#3B7DD8" : "#F3D27A"));
const WINDOW = { x0: 0, y0: 0, x1: 400, y1: 230 };

test("on a pattern the note stays by its mark on a plate, not in the far strip under the window", () => {
  const run = (print) => {
    const mark = { pts: [[50, 40], [120, 40], [120, 70], [50, 70], [50, 40]], color: "#0A84FF", width: 3, item: 0 }, t = words({ x: 60, y: 45, lines: ["这里要注意"] });
    const boxes = [{ item: 0, kind: "rect", x: 50, y: 40, w: 70, h: 30 }, { item: 1, kind: "text", ...bounds(textCorners(t)) }];
    layNotes(strip(), [t], boxes, [mark], [{ type: "rect" }, { type: "text", beside: 0, free: true }], { area: WINDOW, print });
    return { t, b: bounds(textCorners(t)) };
  };
  const near = run([]);
  assert.equal(near.t.plate, true);
  assert.ok(near.b.y < 130, JSON.stringify(near.b));
  const printed = [{ x: 0, y: 0, w: 400, h: 225 }];
  assert.ok(!run(printed).t.plate, "never over printed words");
  assert.ok(!run(null).t.plate, "words not read: no plate on a guess");
});

test("a note far from the words it is about gets a line under them; a near one does not", () => {
  const at = () => ({ x: 50, y: 40, w: 100, h: 20 }), items = [{}, { type: "text", about: {} }];
  const far = tieNotes([words({ x: 60, y: 260 })], items, at);
  assert.deepEqual(far.map((p) => p.pts), [[[50, 62], [150, 62]]]);
  assert.equal(far[0].item, 1);
  assert.deepEqual(tieNotes([words({ x: 160, y: 40 })], items, at), []);
  assert.deepEqual(tieNotes([words({ x: 60, y: 260 })], [{}, {}], at), []);
});

test("a few words with no free place go on a plate by the words they are about, and nobody is asked to move them", () => {
  // Print all over; the words marked are x 20-120, y 40-52, and an own window pushed the note down to y 200.
  const look = lookOf((x, y) => (y % 20 < 12 && x % 6 < 4 ? "#111111" : "#FFFFFF")), rows = Array.from({ length: 15 }, (_, i) => ({ x: 0, y: i * 20, w: 400, h: 12 }));
  const t = { x: 120, y: 200, lines: ["这里要注意"], color: "#0A84FF", size: 16, item: 0, note: true }, box = () => ({ item: 0, kind: "text", ...bounds(textCorners(t)) });
  Object.assign(t, { asked: { x: 120, y: 40, w: 80, h: 21 }, about: { x: 20, y: 40, w: 100, h: 12 } });
  const boxes = [box()], items = [{ type: "text", note: true, free: true, about: { x: 20, y: 40, w: 100, h: 12 } }, { type: "underline" }];
  const r = layNotes(look, [t], boxes, [{ pts: [[20, 54], [120, 54]], color: "#0A84FF", width: 3.4, item: 1 }], items, { area: { x0: 0, y0: 0, x1: 400, y1: 300 }, print: rows });
  assert.deepEqual([r.placed, r.stuck, t.plate], [[1], [], true]);
  assert.ok(Math.abs(t.y - 40) < 60, `by its words, not where the window sent it: ${t.y}`);
  assert.deepEqual(placementWarnings(look, boxes, [t]), []);
});

test("a plate on a pattern settles the note, one over print does not", () => {
  const look = lookOf((x, y) => ((x >> 4) + (y >> 4)) % 2 ? "#3B7DD8" : "#F3D27A"), said = (print) => {
    const t = words({ lines: ["这里要注意"], note: true });
    assert.equal(makeLegible(look, [], [t], { print }).plates.length, 1);
    return placementWarnings(look, [{ item: 1, kind: "text", ...bounds(textCorners(t)) }], [t]).length;
  };
  assert.deepEqual([said([]), said([{ x: 0, y: 200, w: 300, h: 14 }]), said([{ x: 60, y: 52, w: 100, h: 14 }]), said(null)], [1, 0, 1, 1], "nothing read says nothing about what is under it");
});
