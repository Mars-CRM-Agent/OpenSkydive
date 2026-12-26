// Mac m25 and Windows v23 (2026-12-25): blanks end where their rule's ink ends, answers sit centred on them, and an
// answer whose blank is not visible is not written elsewhere on the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inkGrid } from "../src/point/look.js";
import { blanksOf } from "../src/point/place.js";
import { dropStrayAnswers } from "../src/point/keep-in.js";
import { snapItems } from "../src/point/snap.js";

// A white page with a rule at y 63 from x 103 to 177 and a small "°" (three rows, higher up) just after it at 181-185.
function page() {
  const width = 300, height = 100, data = Buffer.alloc(width * height * 4, 250);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if ((y === 63 && x >= 103 && x <= 177) || (y >= 56 && y <= 58 && x >= 181 && x <= 185)) data[i] = data[i + 1] = data[i + 2] = 20;
    data[i + 3] = 255;
  }
  return { width, height, data };
}
const look = (grid) => ({ display: { x: 0, y: 0, width: 300, height: 100 }, image: { width: 300, height: 100 }, grid });

test("a blank ends where its rule's ink ends, not at a cell edge or on the small mark after it", () => {
  const b = blanksOf(look(inkGrid(page())));
  assert.deepEqual(b.map((x) => [x.x0, x.x1, Math.round(x.y)]), [[103, 178, 63]]);
});

test("a short answer that found no blank, beside answers that sat on theirs, is not written", () => {
  const t = (text, seated, extra = {}) => ({ lines: [text], size: 20, color: "blue", seated, item: 0, ...extra });
  const texts = [t("watered", true, { item: 1 }), t("bigger", true, { item: 2 }), t("started", false, { item: 3 }),
    t("Note: the third line is the main idea", false, { item: 4, lines: ["Note:", "the third line"] }), t("A", false, { item: 5, label: true })];
  const gone = dropStrayAnswers(texts, [{}, {}, {}, {}, {}, {}]);
  assert.deepEqual(gone, ["started"]);
  assert.deepEqual(texts.map((x) => x.lines[0]), ["watered", "bigger", "Note:", "A"]);
  assert.deepEqual(dropStrayAnswers([t("x", true, { item: 1 }), t("y", false, { item: 2 })], [{}, {}, {}]), [], "one seated answer is not a pattern");
});

test("a blank the recognizer read as 一 at its left end, under a word box reaching back over it, is still a blank", async () => {
  const { withoutPrintedStrokes } = await import("../src/point/place-question.js");
  const look = { display: { x: 0, y: 0, width: 2560, height: 1440 }, image: { width: 1600, height: 900 } };
  const s = 1.6, tok = (t, x, w) => [t, x / s, 361 / s, w / s, 25 / s];
  // Mac m26 english: "tomatoes were 一" and "（big）" from 766, 109 wide; the rule runs 738-830 at y 386.
  const lines = [{ tokens: [tok("tomatoes", 618, 75), tok("were", 688, 48), tok("一", 731, 24)] }, { tokens: [tok("（big）", 766, 109), tok("than", 872, 45)] }];
  const blank = { x0: 738, x1: 830, y: 386 };
  assert.deepEqual(withoutPrintedStrokes([blank], lines, look), [blank]);
});

test("an answer sent at twice the print size is set small enough to stay inside its blank", async () => {
  const { seatOnBlanks } = await import("../src/point/place.js");
  // One blank on row 5, cells 10-23 (x 100-240): "the most important" sent at 33 px (Mac m26).
  const cols = 40, rows = 30, n = cols * rows, grid = { cell: 10, cols, rows, ink: new Uint8Array(n), inkY: new Float32Array(n), inkH: new Uint8Array(n), lum: new Uint8Array(n).fill(240) };
  for (let c = 10; c < 24; c++) { grid.ink[5 * cols + c] = 1; grid.inkY[5 * cols + c] = 58; grid.inkH[5 * cols + c] = 1; }
  const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 }, dpi: 1, grid };
  const texts = [{ item: 0, x: 100, y: 20, size: 33, lines: ["the most important"] }];
  seatOnBlanks(look, texts, [{ item: 0, kind: "text", x: 100, y: 20, w: 300, h: 37 }]);
  const t = texts[0], w = t.size * 8.36; // the letter-by-letter estimate of this phrase, in em
  assert.ok(t.seated && t.size < 16.5 && t.x >= 100 && t.x + w <= 240, `${t.x} + ${w} at ${t.size}`);
});

test("an underline drawn two words past a sentence's full stop ends at the stop (Mac m27 english-2)", () => {
  const page = [{ text: "in growing food. Now the whole school", tokens: [["in", 100, 270, 14, 18], ["growing", 120, 270, 56, 18], ["food.", 182, 270, 38, 18], ["Now", 226, 270, 32, 18], ["the", 264, 270, 24, 18], ["whole", 294, 270, 44, 18]] }];
  const [u] = snapItems([{ type: "underline", from: [98, 290], to: [290, 290] }], page).items;
  assert.equal(u.to[0], 220, "stops after food.");
});
