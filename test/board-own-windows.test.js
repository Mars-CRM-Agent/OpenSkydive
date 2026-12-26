// Text kept out from under OpenSkydive's own windows (own-windows.js; Windows v33, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { dropOwnFrames, offOwnWindows, ownRects } from "../src/point/own-windows.js";

const windows = [
  { owner: "OpenSkydive", title: "OpenSkydive Command Bar", x: 340, y: 24, width: 600, height: 136, shows: true, cloak: 0 },
  { owner: "OpenSkydive", title: "O", x: 340, y: 24, width: 600, height: 136, shows: false, cloak: 0 },
  { owner: "msedge", title: "blank", x: 0, y: 0, width: 1269, height: 680, shows: true, cloak: 0 },
];

test("only OpenSkydive's visible windows count", () => {
  assert.deepEqual(ownRects(windows), [[340, 24, 940, 160]]);
  assert.deepEqual(ownRects(undefined), []);
});

test("a graph's formula label under the command bar moves to just below it", () => {
  const label = { item: 2, x: 744, y: 112, size: 18, lines: ["y = x²"] };
  const free = { item: 0, x: 808, y: 427, size: 18, lines: ["x"] };
  assert.deepEqual(offOwnWindows(ownRects(windows), [label, free]), [2]);
  assert.equal(label.y, 168);
  assert.equal(free.y, 427, "text clear of the bar stays");
});

test("a look without a window list moves nothing", () => {
  const t = { item: 0, x: 744, y: 112, size: 18, lines: ["y = x²"] };
  assert.deepEqual(offOwnWindows([], [t]), []);
  assert.equal(t.y, 112);
});

test("a rect round the command bar is dropped; a rect elsewhere stays (Windows v34 v3-2)", () => {
  const items = [{ type: "rect", x: 291, y: 52, w: 698, h: 116 }, { type: "rect", x: 100, y: 300, w: 200, h: 100 }];
  const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  const paths = [{ item: 0, pts: box(291, 52, 698, 116) }, { item: 1, pts: box(100, 300, 200, 100) }];
  assert.deepEqual(dropOwnFrames(ownRects(windows), paths, items), [0]);
  assert.deepEqual(paths.map((p) => p.item), [1]);
});
