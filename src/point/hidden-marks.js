// Marks another window hides. A window of another app that lies over the page (look.over: a system alert, a password
// prompt) is drawn above the board, so what is under it is not seen. A box drawn mostly under such a window, a note or
// a point's words under it, were reported done (macOS, 2026-12-28: three of 30 marks on a half-covered balloon).
// Each item mostly hidden is named, so the run fixes it once or ends with the app's existing "not finished".
import { textWidth } from "./board.js";

// A stroke mostly under such windows is hidden; words a window cuts into at all cannot be read ("这里要注" stood at its edge).
const STROKE = 0.6, TEXT = 0.03;
// A line's end this far inside such a window is drawn into it, not just touching its edge (underlines met the edge).
const DEEP = 30;

const inside = ([x, y], r, d = 0) => x > r[0] + d && x < r[2] - d && y > r[1] + d && y < r[3] - d;

// The share of a polyline's length under the rectangles, sampled every 4 points along it.
function strokeShare(pts, rects) {
  let all = 0, hid = 0;
  for (let k = 1; k < pts.length; k++) {
    const [a, b] = [pts[k - 1], pts[k]], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / 4));
    for (let j = 0; j < n; j++) { const t = (j + 0.5) / n, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; all += len / n; if (rects.some((r) => inside(p, r))) hid += len / n; }
  }
  return all ? hid / all : 0;
}

// The share of a text's box under the rectangles (they may overlap one another; the largest single share is enough).
function textShare(t, rects) {
  const w = Math.max(...t.lines.map((l) => textWidth(l, t.size))), h = t.lines.length * t.size * 1.3, area = w * h || 1;
  return Math.max(0, ...rects.map((r) => (Math.max(0, Math.min(t.x + w, r[2]) - Math.max(t.x, r[0])) * Math.max(0, Math.min(t.y + h, r[3]) - Math.max(t.y, r[1]))) / area));
}

/** Notes for the planner on items another window hides: [] when no window lies over the page. */
export function hiddenMarks(look, paths, texts, items) {
  const rects = look?.over ?? [];
  if (!rects.length) return [];
  const hidden = new Set();
  const byItem = new Map();
  for (const p of paths) if (!p.fill && !p.casing && Number.isInteger(p.item)) byItem.set(p.item, [...(byItem.get(p.item) ?? []), p.pts]);
  for (const [i, strokes] of byItem) {
    // An arrow whose head is under such a window points at nothing one can see, however much of its line shows (Windows, 2026-12-29).
    if (items[i]?.type === "arrow" && strokes[0]?.length && rects.some((r) => inside(strokes[0].at(-1), r))) { hidden.add(i); continue; }
    // So does a straight line with an end well under it: drawn to a spot one cannot see, though 59 % of it was under the window (Windows, 2026-12-29).
    if (items[i]?.type === "line" && strokes[0]?.length >= 2 && rects.some((r) => inside(strokes[0][0], r, DEEP) || inside(strokes[0].at(-1), r, DEEP))) { hidden.add(i); continue; }
    const len = (pts) => pts.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - pts[k][0], q[1] - pts[k][1]), 0), total = strokes.reduce((s, pts) => s + len(pts), 0) || 1;
    if (strokes.reduce((s, pts) => s + strokeShare(pts, rects) * len(pts), 0) / total > STROKE) hidden.add(i);
  }
  for (const t of texts) if (Number.isInteger(t.item) && textShare(t, rects) > TEXT) hidden.add(t.item);
  return [...hidden].sort((a, b) => a - b).map((i) => `item ${i + 1} (${items[i]?.type ?? "mark"}) was not written where it can be seen: another window lies over it`);
}
