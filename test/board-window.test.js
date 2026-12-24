// Screen board placement found on the Windows review of 2026-12-24 (docs/screen-board.md): a rule across print read
// as a blank, an option row the recognizer skipped, a blank on the window's last line, writing past the window,
// vertex letters inside the figure and the look's window chosen behind the page.
import test from "node:test";
import assert from "node:assert/strict";
import { withoutPrintedStrokes } from "../src/point/place-question.js";
import { missingChoice } from "../src/point/snap-option.js";
import { blanksOf } from "../src/point/place.js";
import { keepInArea, dropCutAnswers } from "../src/point/keep-in.js";
import { clearLabels, inkBox } from "../src/point/labels.js";

const look = { display: { x: 0, y: 0, width: 1280, height: 720 }, image: { width: 1280, height: 720 } };

test("a rule across recognized words is print, a rule after them is the blank", () => {
  // "6. 若 ∠α = 35°，则 ∠α 的余角是 ____°": the strokes of "= 35°" read as a short blank at y 408.
  const lines = [{ text: "6. 若 ∠α = 35°", tokens: [["6.", 520, 400, 14, 14], ["若", 540, 400, 14, 14], ["∠α=35°", 570, 400, 70, 14]] },
    { text: "则 ∠α 的余角是", tokens: [["则∠α的余角是", 650, 400, 120, 14]] }];
  const kept = withoutPrintedStrokes([{ x0: 570, x1: 640, y: 408 }, { x0: 790, x1: 830, y: 417 }], lines, look);
  assert.deepEqual(kept, [{ x0: 790, x1: 830, y: 417 }]);
});

// A grid of 10 px cells with ink where `at` says.
function grid(at, cols = 128, rows = 72) {
  const ink = new Uint8Array(cols * rows), inkY = new Float32Array(cols * rows), inkH = new Float32Array(cols * rows);
  for (const [r, c, y, h] of at) { ink[r * cols + c] = 1; inkY[r * cols + c] = y; inkH[r * cols + c] = h; }
  return { cols, rows, cell: 10, ink, inkY, inkH };
}

test("an option row the recognizer skipped is found from the labels it read and the print", () => {
  // Two options a row: B. at x 400 and D. at x 400 a row lower were read; A. and C. (with superscripts) were not.
  const lines = [{ text: "B. (a³)² = a⁵", tokens: [["B.", 400, 300, 14, 14]] }, { text: "D. 2a + 3b = 5ab", tokens: [["D.", 400, 330, 14, 14]] }];
  // Print of option C from x 280 to 350 on D's row; a page margin left of it.
  const g = grid(Array.from({ length: 8 }, (_, k) => [33, 28 + k, 337, 10]));
  assert.deepEqual(missingChoice(lines, "C", g, 360, 330), { x: 280, y: 330, w: 14, h: 14 });
  // Without print left of the read column there is no column to point at.
  assert.equal(missingChoice(lines, "C", grid([]), 360, 330), null);
  // One option a row: C. lies between B. and D. at their spacing.
  const one = [{ tokens: [["A.", 400, 300, 14, 14]] }, { tokens: [["B.", 400, 330, 14, 14]] }, { tokens: [["D.", 400, 390, 14, 14]] }];
  assert.deepEqual(missingChoice(one, "C", null, 400, 350), { x: 400, y: 360, w: 14, h: 14 });
});

test("a blank right above the window's bottom stays a blank", () => {
  // The blank at y 562 (row 56), the window's bottom border at 565, the window behind it printing from y 570.
  const cells = [...Array.from({ length: 8 }, (_, k) => [56, 71 + k, 562, 1]), ...Array.from({ length: 8 }, (_, k) => [57, 71 + k, 575, 10])];
  const page = { ...look, grid: grid(cells), window: { x: 7, y: 0, width: 1073, height: 566 } };
  assert.deepEqual(blanksOf(page).map((b) => [b.x0, b.x1, b.y]), [[710, 790, 562]]);
  assert.deepEqual(blanksOf({ ...page, window: null }), [], "without the window the print below counts");
});

test("writing and figures that run past the window come back inside it", () => {
  const area = { x0: 7, y0: 0, x1: 1080, y1: 566 };
  const text = { x: 58, y: 324, lines: Array.from({ length: 10 }, (_, k) => `line ${k}`), size: 20.5, item: 0 };
  const paths = [{ pts: [[100, 500], [300, 700]], item: 1, width: 2.6 }];
  const moved = keepInArea(paths, [text], [new Set([1])], area);
  assert.deepEqual(moved.sort(), [0, 1]);
  const b = inkBox(text);
  assert.ok(b.y1 <= 566 && b.y0 >= 0, `text inside: ${b.y0}-${b.y1}`);
  assert.equal(text.size, 20.5, "it fits once moved: same size");
  assert.ok(Math.max(...paths[0].pts.map((q) => q[1])) <= 566, "figure inside");
  // Seated answers stay on their blank.
  const seated = { x: 700, y: 560, lines: ["20"], size: 20, item: 2, seated: true };
  keepInArea([], [seated], [], area);
  assert.equal(seated.y, 560);
});

test("a vertex letter inside a figure goes outside, by its own corner", () => {
  // A square drawn as three sides under a hexagon's edge; "A" written inside it by its top-right corner (210, 240).
  const paths = [
    { pts: [[150, 240], [120, 188], [150, 136], [210, 136], [240, 188], [210, 240], [150, 240]], item: 0, width: 2.6 },
    { pts: [[150, 240], [150, 300], [210, 300], [210, 240]], item: 1, width: 2.6 },
  ];
  const A = { x: 192, y: 244, lines: ["A"], size: 14, item: 2 };
  clearLabels(paths, [A], { only: () => true });
  const b = inkBox(A), m = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  assert.ok(m[0] > 210 || m[1] < 136 || m[0] < 150 || m[1] > 300 || (m[1] < 240 && m[0] > 225), `outside: ${m}`);
  assert.ok(Math.hypot(m[0] - 210, m[1] - 240) < 30, `by A's corner: ${m}`);
});

test("an answer whose question's blank is cut off by the window's edge is left out, not moved up", () => {
  const area = { x0: 7, y0: 0, x1: 1080, y1: 566 };
  const items = [{ q: "15", text: "16" }, { q: "16", text: "4" }, { text: "note" }];
  const texts = [{ x: 700, y: 520, lines: ["16"], size: 20, item: 0, seated: true }, { x: 700, y: 560, lines: ["4"], size: 20, item: 1 }, { x: 40, y: 560, lines: ["note"], size: 20, item: 2 }];
  assert.deepEqual(dropCutAnswers(texts, items, area), ["16"]);
  assert.deepEqual(texts.map((t) => t.item), [0, 2], "the seated answer and a plain note stay (keepInArea moves the note in)");
  assert.deepEqual(dropCutAnswers(texts, items, area), []);
});
