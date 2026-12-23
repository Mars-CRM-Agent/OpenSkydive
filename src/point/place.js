// Placement fixes the service makes before a board is drawn (docs/screen-board.md), so a planner's few-point
// estimate on a page picture never costs another model turn: an underline drops into the gap under its line of
// print, and a text block that still covers print after the small nudge (check.js nudgeTexts) moves whole into
// the nearest empty area that holds it. Overlaps between the planner's own items are only reported.
import { LIMIT, inkShare, printShare } from "./check.js";

const r1 = (v) => Math.round(v * 10) / 10;

/** Moves each underline down (up to about 24 points) to the first row under it that is free of print. */
export function snapUnderlines(look, paths) {
  if (!look?.grid) return 0;
  const k = look.dpi ?? 1, step = 2 * k;
  let moved = 0;
  for (const p of paths.filter((x) => x.underline && x.pts.length >= 2)) {
    const xs = p.pts.map((q) => q[0]), y = p.pts.reduce((a, q) => a + q[1], 0) / p.pts.length;
    const band = (dy) => ({ x: Math.min(...xs), y: y + dy - k, w: Math.max(...xs) - Math.min(...xs), h: 2 * k });
    if (inkShare(look, band(0)) < 0.2) continue;
    for (let dy = step; dy <= 24 * k; dy += step) {
      if (inkShare(look, band(dy)) < 0.2) { p.pts = p.pts.map(([x, yy]) => [x, r1(yy + dy + k)]); moved++; break; }
    }
  }
  return moved;
}

/** Text blocks still over print: into the nearest empty area of the look that holds them. Returns their item numbers. */
export function relocateTexts(look, texts, boxes, { limit = LIMIT } = {}) {
  if (!look?.grid || !look.empty?.length) return [];
  const s = look.display.width / look.image.width;
  const areas = look.empty.map((a) => ({ x: look.display.x + a.x * s, y: look.display.y + a.y * s, w: a.w * s, h: a.h * s }));
  const taken = [];
  const out = [];
  for (const b of boxes.filter((x) => x.kind === "text")) {
    if (printShare(look, b, texts.find((x) => x.item === b.item)) <= limit) continue;
    const pad = 8 * (look.dpi ?? 1);
    let best = null;
    for (const a of areas) {
      if (a.w < b.w + 2 * pad || a.h < b.h + 2 * pad) continue;
      // The spot in the area nearest the block, below anything already moved there.
      const below = taken.filter((t) => t.area === a).reduce((m, t) => Math.max(m, t.bottom), a.y + pad);
      const x = Math.min(Math.max(b.x, a.x + pad), a.x + a.w - b.w - pad), y = Math.min(Math.max(b.y, below), a.y + a.h - b.h - pad);
      if (y < below - 0.5) continue;
      const d = Math.hypot(x - b.x, y - b.y);
      if (!best || d < best.d) best = { a, x, y, d };
    }
    if (!best) continue;
    const dx = best.x - b.x, dy = best.y - b.y;
    for (const t of texts.filter((x) => x.item === b.item)) { t.x = r1(t.x + dx); t.y = r1(t.y + dy); }
    Object.assign(b, { x: best.x, y: best.y });
    taken.push({ area: best.a, bottom: best.y + b.h + pad });
    out.push(b.item + 1);
  }
  return out;
}

const meet = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** "item 3 (text) overlaps item 5 (axes)": a text block more than a fifth covered by another text block or by axes (shapes
 * hold their own labels, so only those two count). */
export function selfOverlaps(boxes) {
  const out = [];
  for (const t of boxes.filter((b) => b.kind === "text" && b.w * b.h > 0)) {
    for (const o of boxes.filter((b) => b.kind === "text" || b.kind === "axes")) {
      if (o.item === t.item || meet(t, o) / (t.w * t.h) <= 0.2) continue;
      out.push(`item ${t.item + 1} (text) overlaps item ${o.item + 1} (${o.kind})`);
      break;
    }
  }
  return out;
}
