// A choice label the text recognition did not read (snap.js). Windows' recognizer skips whole option rows whose
// formulas carry superscripts ("A. a² · a³ = a⁶", "C. a⁶ ÷ a² = a⁴" on 2026-12-24), so a circle meant for "C."
// stayed on the planner's spot, a row off. The labels it did read (B., D.) fix the layout: options run A, B, C, D
// in rows of 1, 2 or 4, so the missing label's row and column follow from theirs; a column no read label shows is
// found in the picture's ink (the first run of print to the left of the read column on that row).

const LABEL = /^[(（]?([A-H])[.．、)）]/;

/** The read choice labels near (cx, cy): [{i (0 for A), x, y, w, h}], in picture pixels. */
export function choiceLabels(lines, cy, reach = 160) {
  const out = [];
  for (const l of lines) for (const t of l.tokens) {
    const m = LABEL.exec(String(t[0]));
    if (!m || Math.abs(t[2] + t[4] / 2 - cy) > reach) continue;
    const w = (t[3] * m[0].length) / Math.max(1, [...String(t[0])].length);
    out.push({ i: m[1].charCodeAt(0) - 65, x: t[1], y: t[2], w, h: t[4] });
  }
  return out;
}

// The rows of `per` options each that the read labels fit: same row alike, columns in order, rows in order.
function fits(labels, per) {
  for (const a of labels) for (const b of labels) {
    if (a.i >= b.i) continue;
    const ra = Math.floor(a.i / per), rb = Math.floor(b.i / per), ca = a.i % per, cb = b.i % per, h = Math.max(a.h, b.h);
    if (ra === rb && Math.abs(a.y - b.y) > h * 0.7) return false;
    if (ra !== rb && b.y - a.y < h * 1.2) return false;
    if (ca === cb && Math.abs(a.x - b.x) > h * 1.5) return false;
    if (ra === rb && b.x - a.x < h * 2) return false;
  }
  return true;
}

// The run of print just left of x on the picture row band [y, y + h] (grid cells of look.js): {x0, x1}.
function runLeftOf(grid, x, y, h) {
  if (!grid) return null;
  const { cols, cell, ink } = grid, r0 = Math.floor(y / cell), r1 = Math.floor((y + h - 1) / cell);
  const inked = (c) => { for (let r = r0; r <= r1; r++) if (ink[r * cols + c]) return true; return false; };
  let c = Math.floor(x / cell) - 1;
  while (c >= 0 && !inked(c)) c--;
  if (c < 0) return null;
  // Word gaps are a cell or two; a margin is more.
  const right = c + 1;
  let left = c, gap = 0;
  for (c--; c >= 0 && gap <= 2; c--) { if (inked(c)) { left = c; gap = 0; } else gap++; }
  return { x0: left * cell, x1: right * cell };
}

/** Where choice `letter` ("C") is printed when the recognizer missed it: {x, y, w, h} or null. */
export function missingChoice(lines, letter, grid, cx, cy) {
  const want = String(letter).toUpperCase().charCodeAt(0) - 65;
  const labels = choiceLabels(lines, cy).filter((l) => l.i !== want);
  if (labels.length < 2 || want < 0 || want > 7) return null;
  for (const per of [2, 4, 1]) {
    if (!fits(labels, per)) continue;
    const row = Math.floor(want / per), col = want % per;
    const sameRow = labels.find((l) => Math.floor(l.i / per) === row), sameCol = labels.find((l) => l.i % per === col);
    // One option a row: between or beyond the read ones, at their spacing.
    if (per === 1) {
      const [a, b] = labels.sort((p, q) => p.i - q.i);
      // Rows closer than a line apart are not one option each (B. and D. of two a row read as A to D down).
      if ((b.y - a.y) / (b.i - a.i) < a.h * 1.2) return null;
      return { x: a.x, y: a.y + ((want - a.i) * (b.y - a.y)) / (b.i - a.i), w: a.w, h: a.h };
    }
    if (!sameRow) continue;
    const { y, h, w } = sameRow;
    let x = sameCol?.x;
    // The column left of the read one: the run of print to its left on the label's row, an option's length at least
    // (a margin, a page edge or a lone mark is not a column).
    if (x == null && col < sameRow.i % per) {
      const run = runLeftOf(grid, sameRow.x, y, h);
      if (run && run.x1 - run.x0 >= h * 3 && sameRow.x - run.x1 >= h) x = run.x0;
    }
    if (x == null) continue;
    return { x, y, w, h };
  }
  return null;
}
