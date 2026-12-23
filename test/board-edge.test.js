import { test } from "node:test";
import assert from "node:assert/strict";
import { inkGrid } from "../src/point/look.js";
import { blanksOf } from "../src/point/place.js";

// A white page window ending at y 66 with a 1 px frame line at 65 and a dark desktop below; a blank's underline at
// y 63, in the same row of 10 px cells as the frame (as on Windows at 1280x720, 2026-12-23).
function page() {
  const width = 300, height = 100, data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    let v = y >= 66 ? 20 : 250;
    if (y === 65) v = 120; // the window frame
    if (y === 63 && x >= 100 && x < 180) v = 20; // the blank
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { width, height, data };
}
const look = (grid) => ({ display: { x: 0, y: 0, width: 300, height: 100 }, image: { width: 300, height: 100 }, grid });

test("a blank just above the page window's bottom edge is still a blank", () => {
  assert.deepEqual(blanksOf(look(inkGrid(page()))), [], "the frame in the same cells hides it without the edge");
  const b = blanksOf(look(inkGrid(page(), 10, { y: 64, x0: 0, x1: 300 })));
  assert.deepEqual(b.map((x) => [x.x0, x.x1, Math.round(x.y)]), [[100, 180, 63]]);
});
