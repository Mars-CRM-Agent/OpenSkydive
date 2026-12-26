// A vertex letter beside its drawn figure stays there, even with an opening bracket in reach (figure-letters.js;
// geometry-3, Mac m29, 2026-12-25: B, C and D went into the "（" ending a printed line).
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapItems } from "../src/point/snap.js";

const page = [{ text: "求弧 FH 的长（", tokens: [["求", 300, 300, 20, 20], ["弧", 320, 300, 20, 20], ["的", 340, 300, 20, 20], ["长", 360, 300, 20, 20], ["（", 380, 300, 20, 20]] }];

test("a letter at a drawn polygon's corner is its name, not a choice answer", () => {
  const hex = { type: "polygon", points: [[440, 260], [470, 260], [485, 286], [470, 312], [440, 312], [425, 286]] };
  const out = snapItems([hex, { type: "text", x: 412, y: 280, text: "C", size: 16 }], page).items;
  assert.deepEqual(out[1], { type: "text", x: 412, y: 280, text: "C", size: 16 });
});

test("a choice letter with no figure near still goes into the brackets", () => {
  const far = { type: "polygon", points: [[900, 900], [950, 900], [925, 940]] };
  const it = snapItems([far, { type: "text", x: 380, y: 270, text: "C", size: 16 }], page).items[1];
  assert.ok(Math.abs(it.x + 16 * 0.3 - 420) < 1 && Math.abs(it.y + 16 * 0.6 - 310) < 1, `after the bracket: ${it.x},${it.y}`);
});
