// Text kept out from under OpenSkydive's own windows (own-windows.js; Windows v33, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { offOwnWindows, ownRects } from "../src/point/own-windows.js";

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
