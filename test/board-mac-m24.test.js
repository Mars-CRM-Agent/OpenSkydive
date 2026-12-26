// Mac m24 (2026-12-25) misplacements, one test each: a main-idea underline cut at a misread full stop, a corner two
// shapes share lettered twice, and a figure walled in by its own caption.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wholeSentence } from "../src/point/snap-sentence.js";
import { buildBoard, spaceOf } from "../src/point/board.js";
import { clearFigures, inkBox } from "../src/point/labels.js";

test("a full stop read before lower-case words on its row does not end the sentence", () => {
  const t = (w, x, y) => [w, x, y, w.length * 6, 14];
  const flat = [t("grow.", 300, 200), t("The", 10, 260), t("garden", 40, 260), t("taught", 90, 260), t("us", 140, 260), t("that", 160, 260), t("patience", 190, 260), t("is.", 250, 260), t("(important)", 330, 261), t("thing", 400, 262), t("in", 10, 281), t("food.", 30, 281), t("Now", 70, 281)];
  assert.deepEqual(wholeSentence(flat, [flat.slice(1, 8)], "The garden taught us that patience is"), [1, 11]);
});

test("a corner shared by two polygons is lettered once", () => {
  const items = [
    { type: "polygon", labels: ["D", "E", "F", "A", "B", "C"], points: [[95, 90], [135, 90], [155, 125], [135, 160], [95, 160], [75, 125]] },
    { type: "polygon", labels: ["B", "A", "H", "G"], points: [[95, 160], [135, 160], [135, 200], [95, 200]] },
  ];
  const { texts } = buildBoard(items, spaceOf());
  const names = texts.map((x) => x.lines[0]);
  assert.equal(names.filter((n) => n === "A").length, 1);
  assert.equal(names.filter((n) => n === "B").length, 1);
  assert.deepEqual([...new Set(names)].sort(), ["A", "B", "C", "D", "E", "F", "G", "H"]);
});

test("a caption under a figure moves with it and keeps below it", () => {
  const text = { item: 0, lines: ["line 1", "line 2", "line 3"], x: 10, y: 10, size: 20, color: "#fff" };
  const axis = { item: 1, pts: [[40, 60], [40, 300]], width: 3 };
  const cap = { item: 2, lines: ["y = x + 1"], x: 10, y: 296, size: 16, color: "#fff" };
  const texts = [text, cap];
  clearFigures([axis], texts, [new Set([1])], { area: { x0: 0, y0: 0, x1: 400, y1: 420 } });
  const r = inkBox(text), [[ax, ay0], [, ay1]] = axis.pts, c = inkBox(cap);
  assert.ok(ax > r.x1 || Math.min(ay0, ay1) > r.y1, `axis off the text: ${JSON.stringify(axis.pts)}`);
  assert.ok(c.y0 > Math.max(ay0, ay1) && c.x0 <= ax && c.x1 >= ax - 40, `caption still under the axis: ${JSON.stringify(c)}`);
});
