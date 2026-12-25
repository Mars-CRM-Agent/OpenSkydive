import { test } from "node:test";
import assert from "node:assert/strict";
import { inkCheck, inkVerdict } from "../bench/board/ink.js";

// A 100x60 white picture; paint(img, x0, y0, x1, y1, rgb) fills a box.
const blank = () => ({ w: 100, h: 60, px: Buffer.alloc(100 * 60 * 3, 255) });
const paint = (img, x0, y0, x1, y1, [r, g, b]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * img.w + x) * 3; img.px[i] = r; img.px[i + 1] = g; img.px[i + 2] = b; } return img; };
const display = { x: 0, y: 0, width: 100, height: 60 };
const board = { texts: [{ x: 10, y: 10, lines: ["42"], size: 10, color: "#0A84FF" }], paths: [{ pts: [[60, 30], [90, 30]], color: "#FF3B30", width: 3 }] };

test("a board the screen shows passes", () => {
  const drawn = paint(paint(blank(), 11, 11, 25, 20, [10, 132, 255]), 60, 29, 90, 32, [255, 59, 48]);
  const ink = inkCheck(drawn, blank(), board, display);
  assert.deepEqual(ink, { items: 2, shown: 2, missing: [] });
  assert.equal(inkVerdict(ink, false).pass, true);
});

test("a board missing from the screen fails, and so does one the app hid", () => {
  const ink = inkCheck(blank(), blank(), board, display);
  assert.equal(ink.shown, 0);
  assert.equal(inkVerdict(ink, false).pass, false);
  const drawn = paint(paint(blank(), 11, 11, 25, 20, [10, 132, 255]), 60, 29, 90, 32, [255, 59, 48]);
  assert.equal(inkVerdict(inkCheck(drawn, blank(), board, display), true).pass, false);
});

test("ink of the board's colour that the page already had there does not count", () => {
  const page = paint(blank(), 11, 11, 25, 20, [10, 132, 255]); // a blue link printed where the answer goes
  const ink = inkCheck(page, page, { texts: board.texts, paths: [] }, display);
  assert.deepEqual(ink.missing, [0]);
});

test("ink drawn somewhere else than recorded does not count", () => {
  const drawn = paint(blank(), 60, 45, 80, 55, [10, 132, 255]);
  assert.equal(inkCheck(drawn, blank(), { texts: board.texts, paths: [] }, display).shown, 0);
});
