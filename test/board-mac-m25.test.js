// Mac m25 and Windows v23 (2026-12-25): blanks end where their rule's ink ends, answers sit centred on them, and an
// answer whose blank is not visible is not written elsewhere on the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inkGrid } from "../src/point/look.js";
import { blanksOf } from "../src/point/place.js";
import { dropStrayAnswers } from "../src/point/keep-in.js";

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
