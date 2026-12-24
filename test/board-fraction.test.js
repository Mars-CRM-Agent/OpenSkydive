// Stacked fractions on the screen board (src/point/textbox.js): \frac{a}{b} in a text item is drawn as a over b.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../src/point/board.js";
import { splitFractions, lineTop, textHeight, lineWidth, textCorners } from "../src/point/textbox.js";
import { mathText } from "../src/point/mathtext.js";
import { inkBox } from "../src/point/labels.js";

const flat = { s: 1, ox: 0, oy: 0, nx: 1, ny: 1, dpi: 1 };

test("a fraction in a text item keeps the plain line and gets its stacked pieces", () => {
  const { texts } = buildBoard([{ type: "text", x: 10, y: 20, size: 20, text: "2. 化简：\ny = \\frac{(x+1)(x-1)}{x-1} = x + 1\n答案：B" }], flat);
  const [t] = texts;
  assert.deepEqual(t.lines, ["2. 化简：", "y = ((x+1)(x−1))/(x−1) = x + 1", "答案：B"].map((l) => l.replace(/−/g, "-")));
  assert.equal(t.fracs[0], null);
  assert.deepEqual(t.fracs[1], ["y = ", { n: "(x+1)(x-1)", d: "x-1" }, " = x + 1"]);
  assert.equal(t.fracs[2], null);
  // The fraction line is taller, and what follows moves down.
  assert.equal(lineTop(t, 1), 20 * 1.3);
  assert.equal(lineTop(t, 2), 20 * 1.3 + 20 * 2.5);
  assert.equal(textHeight(t), 20 * (1.3 * 2 + 2.5));
  assert.equal(textCorners(t)[1][1], 20 + textHeight(t));
  assert.ok(inkBox(t).y1 > 20 + 20 * 3.8, "the ink box covers the taller block");
  // Stacked, the line is narrower than its one-line form.
  assert.ok(lineWidth(t, 1) < lineWidth({ ...t, fracs: null }, 1));
});

test("text with no fraction carries no fracs, a nested fraction stays one-line inside the outer one", () => {
  assert.equal(buildBoard([{ type: "text", x: 0, y: 0, text: "x ≠ 1" }], flat).texts[0].fracs, undefined);
  const { line, pieces } = splitFractions(mathText("\\frac{1}{\\frac{1}{2}}", { stack: true }));
  assert.equal(line, "1/(1/2)");
  assert.deepEqual(pieces, [{ n: "1", d: "1/2" }]);
  assert.equal(mathText("\\frac{22\\pi}{5}"), "22π/5", "labels and the card keep the one-line form");
});
