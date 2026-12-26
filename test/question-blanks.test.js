import { test } from "node:test";
import assert from "node:assert/strict";
import { questionBlanks } from "../src/point/place-question.js";

// A numbered page in screen points (picture = screen): question n's line at y = 100 + 32 n, its number at x 100 and
// its words after it; its blank at x 300-380 on that line. unread: numbers whose line the recognizer missed entirely
// (Windows v17: "8." and "11." gone); bare: lines read as the number alone ("10." without its words).
const look = { display: { x: 0, y: 0, width: 1280, height: 720 }, image: { width: 1280, height: 720 } };
function page(n, { unread = [], bare = [], extra = [], cut = [], gapAfter = Infinity } = {}) {
  const lines = [], blanks = [];
  for (let q = 1; q <= n; q++) {
    const y = 100 + 32 * q + (q > gapAfter ? 32 : 0);
    if (!unread.includes(q)) lines.push({ text: bare.includes(q) ? `${q}.` : `${q}. 若 x =`, tokens: bare.includes(q) ? [[`${q}.`, 100, y, 18, 14]] : [[`${q}.`, 100, y, 18, 14], ["若", 130, y, 14, 14], ["x", 150, y, 10, 14], ["=", 170, y, 10, 14]] });
    if (!cut.includes(q)) blanks.push({ x0: bare.includes(q) ? 520 : 300, x1: bare.includes(q) ? 600 : 380, y: y + 14 });
  }
  for (const e of extra) { lines.push(e.line); blanks.push(e.blank); }
  return { lines, blanks };
}
const answers = (n) => Array.from({ length: n }, (_, i) => ({ type: "text", q: String(i + 1), text: String(i + 1) }));
const qOfBlank = (m, blanks) => [...m].map(([i, b]) => [i + 1, Math.round((blanks[b].y - 14 - 100) / 32)]);

test("every answer takes its own question's blank when one question's number is not read", () => {
  const { lines, blanks } = page(8, { unread: [5] });
  const m = questionBlanks(answers(8), lines, blanks, look);
  assert.equal(m.size, 8);
  for (const [item, q] of qOfBlank(m, blanks)) assert.equal(q, item);
});

test("two questions in a row unread, and a line read as its number alone (v17 on Windows)", () => {
  const { lines, blanks } = page(16, { unread: [8, 11, 12], bare: [10, 15] });
  const m = questionBlanks(answers(16), lines, blanks, look);
  assert.equal(m.size, 16);
  for (const [item, q] of qOfBlank(m, blanks)) assert.equal(q, item);
});

test("a question with two blanks keeps both, the next question keeps its own", () => {
  // Question 4: "则另一个根为 ____" on its line and "m = ____" on the line under it.
  const { lines, blanks } = page(6, { gapAfter: 4, extra: [{ line: { text: "m =", tokens: [["m", 120, 260, 10, 14], ["=", 134, 260, 10, 14]] }, blank: { x0: 150, x1: 230, y: 274 } }] });
  const items = [...answers(6), { type: "text", q: "4", text: "m=-4" }];
  const m = questionBlanks(items, lines, blanks, look);
  assert.equal(blanks[m.get(3)].y, 242); // question 4's first answer on its own line
  assert.equal(blanks[m.get(6)].y, 274); // its second answer on "m = ____"
  assert.equal(blanks[m.get(4)].y, 306); // question 5 on its own
});

test("the last question's blank cut off by the window: no blank for it, and none of another question's", () => {
  const { lines, blanks } = page(6, { cut: [6] });
  const m = questionBlanks(answers(6), lines, blanks, look);
  assert.equal(m.has(5), false);
  for (const [item, q] of qOfBlank(m, blanks)) assert.equal(q, item);
  // Unread number and cut blank together: as many blanks as answers or none.
  const p2 = page(6, { unread: [6], cut: [6] });
  const m2 = questionBlanks(answers(6), p2.lines, p2.blanks, look);
  assert.equal(m2.has(5), false);
  for (const [item, q] of qOfBlank(m2, p2.blanks)) assert.equal(q, item);
});

test("each recognized line's box in global coordinates, for the result card to keep off (print)", async () => {
  const { lineBoxes } = await import("../src/point/place-question.js");
  const look = { display: { x: 100, y: 50, width: 2000 }, image: { width: 1000 } };
  const [b] = lineBoxes([{ tokens: [["1.", 10, 20, 12, 16], ["若", 30, 18, 16, 20]] }], look);
  assert.deepEqual(b, { x0: 120, x1: 192, y0: 86, y1: 126 });
});
