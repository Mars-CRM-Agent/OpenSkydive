// A circled choice whose letter the planner never wrote gets it in the question's empty brackets (Mac m23 function-2,
// 2026-12-25: option B ringed, "( )" of question 2 left empty).
import { test } from "node:test";
import assert from "node:assert/strict";
import { letterForCircles } from "../src/point/snap-bracket.js";

const id = { toItem: (v) => v, toItemY: (v) => v, fromItem: (v) => v, fromItemY: (v) => v };
// "2. 函数 … 的图像是（　　）" at y 100, its options one line below.
const lines = [{ tokens: [["2.函数的图像是（　　）", 100, 100, 220, 20]] }, { tokens: [["B.去掉点(1,2)的直线", 300, 140, 200, 20]] }];

test("a circled choice with no letter text writes its letter in the brackets above", () => {
  const out = letterForCircles([{ type: "circle", text: "B.", x: 310, y: 150 }], lines, null, id);
  const b = out.find((it) => it.text === "B");
  assert.ok(b, "letter added");
  assert.equal(b.fixed, true);
  assert.ok(b.x > 260 && b.x < 320 && b.y > 95 && b.y < 112, `in the brackets: ${b.x},${b.y}`);
});

test("nothing is added when the letter is already written", () => {
  const items = [{ type: "circle", text: "B.", x: 310, y: 150 }, { type: "text", text: "B", x: 285, y: 100 }];
  assert.equal(letterForCircles(items, lines, null, id), items);
});

test("nothing is added when no empty brackets lie above the circle", () => {
  const items = [{ type: "circle", text: "B.", x: 310, y: 150 }];
  assert.equal(letterForCircles(items, [lines[1]], null, id), items);
});
