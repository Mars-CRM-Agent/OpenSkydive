// The screen board's writing stays inside the looked-at window (docs/screen-board.md). A planner's working of ten
// lines ran past the bottom of the page's window onto the window behind it, and a pair of axes started below it
// (Windows, 2026-12-24). Here, after layout and before figures and labels make way for each other: each text
// block and each figure (its strokes and labels, by item) that runs out of the area moves back in, and one taller
// or wider than the area is first made smaller to fit.
import { textCorners } from "./board.js";

const box = (pts) => ({ x0: Math.min(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), x1: Math.max(...pts.map((q) => q[0])), y1: Math.max(...pts.map((q) => q[1])) });
const r1 = (v) => Math.round(v * 10) / 10;
// The shift that brings [a0, a1] into [z0, z1] (it fits: a1 - a0 <= z1 - z0).
const into = (a0, a1, z0, z1) => (a0 < z0 ? z0 - a0 : a1 > z1 ? z1 - a1 : 0);

/**
 * Moves texts and figures that run out of the area back into it, smaller when they cannot fit (a text taller than
 * the area down to 0.6 of its size, figures down to 0.5, their labels to 0.7). groups: [Set of item indices] (a figure's items); seated
 * texts (on a blank) and labels of a figure stay with their own. Returns the items that moved.
 */
export function keepInArea(paths, texts, groups, area, { margin = 4 } = {}) {
  if (!area) return [];
  const z = { x0: area.x0 + margin, y0: area.y0 + margin, x1: area.x1 - margin, y1: area.y1 - margin };
  const W = z.x1 - z.x0, H = z.y1 - z.y0, moved = [];
  const grouped = new Set(groups.flatMap((g) => [...g]));
  for (const t of texts) {
    if (grouped.has(t.item) || t.seated) continue;
    let b = box(textCorners(t));
    if (b.x0 >= z.x0 && b.y0 >= z.y0 && b.x1 <= z.x1 && b.y1 <= z.y1) continue;
    // Too tall: smaller. Too wide is for fitToAreas (place.js), which breaks or names it; here it only starts inside.
    const k = Math.max(0.6, Math.min(1, H / (b.y1 - b.y0)));
    if (k < 1) { t.size = r1(t.size * k); b = box(textCorners(t)); }
    t.x = r1(t.x + (b.x1 - b.x0 > W ? Math.max(0, z.x0 - b.x0) : into(b.x0, b.x1, z.x0, z.x1))); t.y = r1(t.y + into(b.y0, b.y1, z.y0, z.y1));
    moved.push(t.item);
  }
  for (const g of groups) {
    const gp = paths.filter((p) => g.has(p.item)), gt = texts.filter((t) => g.has(t.item));
    if (!gp.length) continue;
    const b = box([...gp.flatMap((p) => p.pts), ...gt.flatMap(textCorners)]);
    if (b.x0 >= z.x0 && b.y0 >= z.y0 && b.x1 <= z.x1 && b.y1 <= z.y1) continue;
    const k = Math.max(0.5, Math.min(1, W / (b.x1 - b.x0), H / (b.y1 - b.y0)));
    const c = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    const s = { x0: c[0] + (b.x0 - c[0]) * k, y0: c[1] + (b.y0 - c[1]) * k, x1: c[0] + (b.x1 - c[0]) * k, y1: c[1] + (b.y1 - c[1]) * k };
    const dx = into(s.x0, s.x1, z.x0, z.x1), dy = into(s.y0, s.y1, z.y0, z.y1);
    const T = (q) => [r1(c[0] + (q[0] - c[0]) * k + dx), r1(c[1] + (q[1] - c[1]) * k + dy)];
    for (const p of gp) p.pts = p.pts.map(T);
    // A label shrinks with the figure, down to 0.7 (ticks of smaller axes would run into each other at full size); its
    // middle follows the figure, and so does where it was meant to be (labels.js).
    for (const t of gt) {
      const m = box(textCorners(t)), q = T([(m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2]);
      if (k < 1) t.size = r1(t.size * Math.max(0.7, k));
      const n = box(textCorners(t)), ex = q[0] - (n.x0 + n.x1) / 2, ey = q[1] - (n.y0 + n.y1) / 2;
      t.x = r1(t.x + ex); t.y = r1(t.y + ey);
      if (t.at) t.at = T(t.at);
    }
    moved.push(...g);
  }
  return [...new Set(moved)];
}

/**
 * Answers to a numbered question (q) that found no blank and run past the window's top or bottom edge: their question's
 * blank is cut off there, and moving them in would set them between two other questions (Mac long page, 2026-12-25:
 * question 16's "4" floated between 15 and 16). They are taken out of texts and left for after a scroll. Returns the
 * questions left out.
 */
export function dropCutAnswers(texts, items, area, { margin = 4 } = {}) {
  if (!area) return [];
  const out = [];
  for (let k = texts.length - 1; k >= 0; k--) {
    const t = texts[k], q = items[t.item]?.q;
    if (q == null || t.seated || t.label) continue;
    const b = box(textCorners(t));
    if (b.y1 <= area.y1 - margin && b.y0 >= area.y0 + margin) continue;
    texts.splice(k, 1);
    out.unshift(String(q));
  }
  return out;
}

/**
 * Numbered questions whose printed line the area's bottom edge cuts, that the board wrote no answer for: the planner
 * skipped them and then said every blank was filled (Mac long page, 2026-12-25: question 16 half under the window's
 * edge). Only for a board that writes answers: a line under a sentence was called unfinished because a row at the edge
 * began with "0." (macOS, 2026-12-26). lines: the look's words in picture pixels; s: display points per picture pixel.
 * Returns their numbers.
 */
export function cutQuestions(lines, look, items, texts, area, { margin = 4 } = {}) {
  if (!area || !lines?.length || !look?.display || !look.image) return [];
  if (!items.some((it) => it?.q != null || (it?.type === "text" && !it.note && it.on !== "axes"))) return [];
  const s = look.display.width / look.image.width, Y = (y) => look.display.y + y * s;
  const said = new Set([...texts.map((t) => items[t.item]?.q), ...items.map((it) => it?.q)].filter((q) => q != null).map(String));
  const on = (y0, y1) => texts.some((t) => { const b = box(textCorners(t)); return b.y1 > y0 && b.y0 < y1; });
  const out = [], numbered = [];
  for (const l of lines) {
    const ts = l.tokens ?? [], m = /^([1-9]\d?)[.．、]/.exec(String(ts[0]?.[0] ?? ""));
    if (!m) continue;
    const y0 = Math.min(...ts.map((t) => t[2])), y1 = Math.max(...ts.map((t) => t[2] + t[4]));
    numbered.push({ q: Number(m[1]), x: ts[0][1], y0, y1 });
    // A text written on that line answers it even without its number.
    if (!said.has(m[1]) && Y(y1) >= area.y1 - margin && Y(y0) <= area.y1 && !on(Y(y0), Y(y1))) out.push(m[1]);
  }
  // A line cut in half is often not read at all: ink between the last numbered line and the edge, right under its
  // number, is the next question's (its number one more).
  const g = look.grid, last = numbered.sort((p, q) => p.y1 - q.y1).at(-1);
  if (g && last && !out.length && !said.has(String(last.q + 1))) {
    const edge = (area.y1 - look.display.y) / s, r0 = Math.ceil((last.y1 + 4) / g.cell), r1 = Math.floor(edge / g.cell) - 1;
    const c0 = Math.floor(last.x / g.cell), c1 = Math.min(g.cols, c0 + 6);
    let ink = false;
    for (let r = Math.max(r0, r1 - 1); r <= r1 && !ink; r++) for (let c = c0; c < c1 && !ink; c++) ink = !!g.ink[r * g.cols + c];
    if (ink && edge - last.y1 < (last.y1 - last.y0) * 4 && !on(Y(last.y1 + 2), area.y1)) out.push(String(last.q + 1));
  }
  return out;
}

/**
 * Fill-in answers that found no blank, on a page where the others sat on theirs: written where the planner put them,
 * they land on the page away from any question ("started" under the passage when another window covered its blank,
 * Windows v23, 2026-12-25). Short one-line texts of the seated answers' size and colour, not labels of a figure,
 * are taken off; returns their words for the reply.
 */
export function dropStrayAnswers(texts, items, inFigure = new Set()) {
  const seated = texts.filter((t) => t.seated && !items[t.item]?.fixed && t.lines.length === 1);
  if (seated.length < 2) return [];
  const sizes = seated.map((t) => t.size).sort((a, b) => a - b), mid = sizes[sizes.length >> 1];
  const colors = new Set(seated.map((t) => t.color));
  const out = [];
  for (let k = texts.length - 1; k >= 0; k--) {
    const t = texts[k], it = items[t.item] ?? {};
    if (t.seated || t.label === true || it.fixed || it.q != null || inFigure.has(t.item) || t.lines.length !== 1) continue;
    if ([...t.lines[0]].length > 24 || !colors.has(t.color) || t.size < mid * 0.6 || t.size > mid * 1.6) continue;
    texts.splice(k, 1);
    out.unshift(t.lines[0]);
  }
  return out;
}
