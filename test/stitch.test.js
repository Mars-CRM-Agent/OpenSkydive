import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedBands, findShift, isLongShot, readBmp, rowHashes, stitch, writeBmp } from "../src/point/stitch.js";

const W = 12;
// A page of distinct rows (with a few flat runs, like blank lines), seen through a window that has a
// fixed 10-row header and 5-row footer around an 85-row moving band.
const pageRow = (y) => (y % 17 === 3 ? Buffer.alloc(W * 4, 255) : Buffer.from(Array.from({ length: W * 4 }, (_, i) => (y * 31 + i * 7 + (y >> 3)) & 255)));
const fixedRow = (tag, y) => Buffer.alloc(W * 4, tag + y);
function frame(offset) {
  const rows = [];
  for (let y = 0; y < 10; y++) rows.push(fixedRow(10, y));
  for (let y = 0; y < 85; y++) rows.push(pageRow(offset + y));
  for (let y = 0; y < 5; y++) rows.push(fixedRow(100, y));
  return { width: W, height: 100, data: Buffer.concat(rows) };
}

test("long-shot words, Chinese and English", () => {
  for (const s of ["截一张长截图", "把这页滚动截图", "整页截图发给豆包", "take a long screenshot", "a scrolling screenshot of this", "full-page screenshot"]) assert.ok(isLongShot(s), s);
  for (const s of ["截个图", "this is long", "screenshot this"]) assert.ok(!isLongShot(s), s);
});

test("BMP round trip keeps the pixels and order", () => {
  const img = frame(7);
  const back = readBmp(writeBmp(img));
  assert.equal(back.width, W);
  assert.equal(back.height, 100);
  assert.ok(back.data.equals(img.data));
});

test("fixed bands and shift between two frames", () => {
  const a = rowHashes(frame(0)), b = rowHashes(frame(51));
  assert.deepEqual(fixedBands(a, b), { top: 10, bottom: 5 });
  assert.equal(findShift(a, b, 10, 5).shift, 51);
});

test("stitch joins scrolled frames and stops where the page ends", () => {
  // Scrolls of 51 rows, the last one short (the page ends at offset 140), then no movement.
  const offsets = [0, 51, 102, 140, 140, 140];
  const img = stitch(offsets.map(frame));
  const want = Buffer.concat([
    ...Array.from({ length: 10 }, (_, y) => fixedRow(10, y)),
    ...Array.from({ length: 140 + 85 }, (_, y) => pageRow(y)),
    ...Array.from({ length: 5 }, (_, y) => fixedRow(100, y)),
  ]);
  assert.equal(img.height, 10 + 225 + 5);
  assert.equal(img.frames, 4);
  assert.ok(img.data.equals(want));
});

test("a page that never moves gives the first frame", () => {
  const img = stitch([frame(0), frame(0)]);
  assert.equal(img.height, 100);
  assert.ok(img.data.equals(frame(0).data));
});
