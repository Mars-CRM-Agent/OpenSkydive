// Stroke sets for bench/pen-win/pauses.js, in pixels from the top-left of a 225 x 160 tile (Paint's
// first canvas, 1156 x 268 on the ROG, holds five in a row), and the
// figure for the before/after timing: a cat of 57 strokes and 1,283 points, the size of the run in
// #240 (57 strokes / 1,283 points), in units of the canvas (0..1).
export const TILE = { width: 225, height: 160 };

const grid = (cols, rows, dx, dy, f) => Array.from({ length: cols * rows }, (_, i) => f(12 + (i % cols) * dx, 12 + Math.floor(i / cols) * dy));

// Short: 30 dashes of 12 px (two points each). Long: 4 zigzags of 200 px, 10 points each.
// Dense: 80 dashes of 6 px, 14 px apart, drawn back to back.
export const GROUPS = {
  short: grid(6, 5, 36, 28, (x, y) => [[x, y], [x + 12, y + 4]]),
  long: Array.from({ length: 4 }, (_, s) => Array.from({ length: 10 }, (_, k) => [12 + k * 22, 20 + s * 34 + (k % 2 ? 14 : 0)])),
  dense: grid(10, 8, 14, 14, (x, y) => [[x, y], [x + 5, y + 3]]),
};

const arc = (cx, cy, rx, ry, a0, a1, n) => Array.from({ length: n }, (_, k) => {
  const a = a0 + ((a1 - a0) * k) / (n - 1);
  return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
});
const seg = (x0, y0, x1, y1, n) => Array.from({ length: n }, (_, k) => [x0 + ((x1 - x0) * k) / (n - 1), y0 + ((y1 - y0) * k) / (n - 1)]);
const T = 2 * Math.PI;

function cat() {
  const s = [
    arc(0.5, 0.3, 0.12, 0.11, 0, T, 60), // head
    seg(0.41, 0.23, 0.42, 0.12, 12).concat(seg(0.42, 0.12, 0.47, 0.2, 12)), // ears
    seg(0.59, 0.23, 0.58, 0.12, 12).concat(seg(0.58, 0.12, 0.53, 0.2, 12)),
    arc(0.46, 0.28, 0.02, 0.015, 0, T, 16), arc(0.54, 0.28, 0.02, 0.015, 0, T, 16), // eyes
    arc(0.46, 0.28, 0.005, 0.006, 0, T, 8), arc(0.54, 0.28, 0.005, 0.006, 0, T, 8),
    arc(0.5, 0.33, 0.012, 0.008, 0, T, 10), // nose
    arc(0.485, 0.35, 0.015, 0.012, 0, Math.PI, 12), arc(0.515, 0.35, 0.015, 0.012, 0, Math.PI, 12), // mouth
    arc(0.5, 0.62, 0.17, 0.2, 0, T, 80), // body
    arc(0.69, 0.7, 0.12, 0.12, -Math.PI / 2, Math.PI / 2, 40), // tail
  ];
  for (const side of [-1, 1]) for (let k = 0; k < 3; k++) s.push(seg(0.5 + side * 0.03, 0.33 + k * 0.012, 0.5 + side * 0.16, 0.31 + k * 0.03, 10)); // whiskers
  for (const x of [0.4, 0.46, 0.54, 0.6]) { s.push(seg(x, 0.78, x, 0.88, 14)); s.push(arc(x, 0.89, 0.02, 0.01, 0, T, 12)); } // legs, paws
  while (s.length < 57) { const k = s.length - 25; s.push(arc(0.5 + ((k % 8) - 3.5) * 0.035, 0.5 + Math.floor(k / 8) * 0.06, 0.012, 0.02, 0, Math.PI, 12)); } // fur
  return s;
}

// The cat with its points resampled so the strokes hold 1,283 points in all (at least two each).
export function figure(points = 1283) {
  const s = cat();
  const have = s.reduce((a, l) => a + l.length, 0);
  let left = points;
  return s.map((l, i) => {
    const n = i === s.length - 1 ? left : Math.max(2, Math.round((l.length * points) / have));
    left -= n;
    return Array.from({ length: n }, (_, k) => l[Math.min(l.length - 1, Math.round((k * (l.length - 1)) / Math.max(1, n - 1)))]);
  });
}
