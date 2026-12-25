// A single capital beside a drawn figure's corner is that corner's name, not a choice answer: geometry-3 (Mac m29,
// 2026-12-25) had its vertex letters B, C and D sent into the "（" at the end of a printed line, on the paper.

const pt = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]) ? [+p[0], +p[1]] : null;
const KINDS = new Set(["line", "arrow", "polyline", "polygon", "angle", "arc", "rect", "point"]);

/** Corners of the drawn figures among items, in the items' own space (circles and underlines are not figures here). */
export function figureCorners(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== "object" || !KINDS.has(it.type) || it.on === "axes") continue;
    for (const p of Array.isArray(it.points) ? it.points : []) { const q = pt(p); if (q) out.push(q); }
    for (const p of [it.from, it.to]) { const q = pt(p); if (q) out.push(q); }
    if (Number.isFinite(it.x) && Number.isFinite(it.y)) out.push([it.x, it.y]);
  }
  return out;
}

/** True when a one-letter text item sits within reach of a figure corner. */
export function namesCorner(it, corners, size = 16) {
  if (!corners.length || !Number.isFinite(it?.x) || !Number.isFinite(it?.y)) return false;
  const reach = Math.max(40, size * 3);
  return corners.some(([x, y]) => Math.hypot(x - it.x, y - it.y) <= reach);
}
