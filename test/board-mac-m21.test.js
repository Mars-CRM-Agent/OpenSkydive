// Rules from the Mac m21 takes the founder failed (2026-12-25): each vertex letter by its own corner, a choice letter
// in brackets the recognizer did not read, a question cut by the window's edge, a sentence kept to the front window.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearLabels, clashes, inkBox } from "../src/point/labels.js";
import { gridBrackets } from "../src/point/snap-bracket.js";
import { cutQuestions } from "../src/point/keep-in.js";
import { snapItems } from "../src/point/snap.js";

test("each letter of one polygon stays by its own corner", () => {
  // A hexagon (item 0) whose six letters are one item; a square (item 1) under its bottom edge B-A.
  const corners = { D: [150, 136], E: [210, 136], F: [240, 188], A: [210, 240], B: [150, 240], C: [120, 188] };
  const paths = [
    { pts: [corners.D, corners.E, corners.F, corners.A, corners.B, corners.C, corners.D], item: 0, width: 2.6, closed: true },
    { pts: [[150, 240], [150, 300], [210, 300], [210, 240]], item: 1, width: 2.6 },
  ];
  const at = { D: [140, 115], E: [212, 115], F: [250, 175], A: [214, 244], B: [131, 244], C: [100, 180] };
  const texts = Object.entries(at).map(([k, [x, y]]) => ({ x, y, lines: [k], size: 16, item: 0 }));
  clearLabels(paths, texts, { only: () => true });
  for (const t of texts) {
    const b = inkBox(t), m = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    const near = Object.entries(corners).sort((p, q) => Math.hypot(p[1][0] - m[0], p[1][1] - m[1]) - Math.hypot(q[1][0] - m[0], q[1][1] - m[1]))[0][0];
    assert.equal(near, t.lines[0], `${t.lines[0]} at ${m} is nearest ${near}`);
  }
});

const gridOf = (cols, rows, marks) => {
  const n = cols * rows, g = { cell: 10, cols, rows, ink: new Uint8Array(n), lum: new Float32Array(n).fill(240) };
  for (const [r, c] of marks) g.ink[r * cols + c] = 1;
  return g;
};

test("a choice letter finds empty brackets at a line's end from the ink alone", () => {
  // Row 5: words in cells 2-10, "（" ... gap of three cells ... "）" in cell 14, then nothing.
  const g = gridOf(40, 10, [...Array.from({ length: 9 }, (_, k) => [5, 2 + k]), [5, 14]]);
  const at = gridBrackets(g, 120, 50, 160);
  assert.ok(at && at.x === 125 && at.y === 55, JSON.stringify(at));
  assert.equal(gridBrackets(gridOf(40, 10, [[5, 2], [5, 3]]), 120, 50, 160), null, "no pair, no spot");
});

test("a numbered question the window's edge cuts and the board did not answer is named", () => {
  const look = { display: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 400, height: 300 }, grid: gridOf(40, 30, [[27, 2], [27, 3]]) };
  const lines = [{ tokens: [["14.", 20, 230, 14, 12]] }, { tokens: [["15.", 20, 252, 14, 12]] }];
  const area = { x0: 0, y0: 0, x1: 400, y1: 290 };
  assert.deepEqual(cutQuestions(lines, look, [{ q: "15" }], [], area), ["16"]);
  assert.deepEqual(cutQuestions(lines, look, [{ q: "16" }], [], area), [], "answered");
  assert.deepEqual(cutQuestions(lines, { ...look, grid: gridOf(40, 30, []) }, [{ q: "15" }], [], area), [], "nothing under 15");
  const edge = [{ tokens: [["0.", 20, 280, 14, 12]] }, { tokens: [["3.", 20, 282, 14, 12]] }];
  assert.deepEqual(cutQuestions(edge, look, [{ q: "1" }], [], area), ["3"], "no question is number 0");
  assert.deepEqual(cutQuestions(lines, look, [{ type: "underline", text: "15" }, { type: "text", text: "read this", note: true }], [], area), [], "a mark and its note answer no question");
});

test("a sentence runs on through the front window's words only", () => {
  const lines = [
    { tokens: [["expected.", 300, 240, 60, 14]] },
    { tokens: [["C）", 930, 247, 12, 12]] },
    { tokens: [["The", 386, 260, 21, 14], ["garden", 405, 260, 37, 14], ["taught", 440, 260, 35, 14], ["us", 473, 260, 16, 14], ["that", 487, 260, 23, 14], ["patience", 508, 260, 44, 14], ["is", 550, 260, 14, 14]] },
    { tokens: [["(important)", 663, 261, 59, 16], ["thing", 719, 262, 33, 15]] },
    { tokens: [["Paste", 898, 270, 26, 12], ["a", 921, 270, 10, 11], ["key", 928, 270, 17, 12]] },
    { tokens: [["in", 386, 281, 12, 14], ["growing", 396, 281, 44, 14], ["food.", 438, 281, 28, 14], ["Now", 464, 281, 27, 14]] },
  ];
  const items = [{ type: "underline", text: "The garden taught us that patience is" }, { type: "underline", text: "in growing food." }];
  const { items: out } = snapItems(items, lines, { window: { x: 0, y: 0, w: 800, h: 600 } });
  const segs = out[0].segments;
  assert.equal(segs.length, 2, JSON.stringify(segs));
  assert.ok(segs[0][1][0] >= 750 && segs[1][1][0] >= 464, "to thing, then to food.");
  assert.ok(out[1].merged, "the second underline joins the first");
});

test("a corner's letter with no clean spot takes the size that clashes least, not the full size (Mac m27 geometry-1)", () => {
  // clearLabels' input as the board had it: hexagon, square, arc FH and the 150° angle round A; "A" sent at size 33.
  const d = JSON.parse(readFileSync(new URL("./data/board-m27-geometry-1.json", import.meta.url), "utf8"));
  const only = new Set(d.texts.filter((t) => t._only).map((t) => t.lines[0])), texts = d.texts.map(({ _only, ...t }) => t);
  clearLabels(d.paths, texts, { area: d.area, axes: new Set(d.axes), only: (t) => only.has(t.lines[0]) });
  const a = texts.find((t) => t.lines[0] === "A");
  assert.equal(clashes(a, d.paths, texts.filter((t) => t !== a)).paths.length, 0, `A at ${a.x},${a.y} size ${a.size}`);
  assert.ok(a.size < 33);
});
