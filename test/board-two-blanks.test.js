import { test } from "node:test";
import assert from "node:assert/strict";
import { placeByQuestion } from "../src/point/place-question.js";

const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 } };
const id = { toItem: (v) => v, toItemY: (v) => v };
// 4. "the other root is ____, m =" with m's blank at the start of the next line; 5. below.
const lines = [
  { text: "4. 已知 -1 是方程的一个根，则另一个根为 ____，m =", tokens: [["4.", 20, 100, 14, 14], ["根为", 150, 100, 30, 14], ["，m =", 250, 100, 30, 14]] },
  { text: "5. 一个圆锥", tokens: [["5.", 20, 160, 14, 14], ["一个圆锥", 40, 160, 60, 14]] },
];
const blanks = [{ x0: 185, x1: 245, y: 114 }, { x0: 20, x1: 80, y: 137 }];

test("two answers to one question take its two blanks in reading order, even with coordinates a line low", () => {
  // Mac m29 (2026-12-25): "4" aimed a line below the first blank and "-4" lower still; "4" took m's blank.
  const [a, b] = placeByQuestion([{ type: "text", text: "4", q: "4", x: 200, y: 130 }, { type: "text", text: "-4", q: "4", x: 60, y: 150 }], lines, blanks, look, id);
  assert.deepEqual([a.x, a.y], [187, 92]);
  assert.deepEqual([b.x, b.y], [22, 115]);
});

test("a single answer with coordinates keeps them", () => {
  const [a] = placeByQuestion([{ type: "text", text: "4", q: "4", x: 200, y: 130 }], lines, blanks, look, id);
  assert.deepEqual([a.x, a.y], [200, 130]);
});
