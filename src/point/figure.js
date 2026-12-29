// Figures keep their shape on the screen board (docs/screen-board.md). A hosted planner answers on a 0-1000 grid
// (spaceOf norm), which a wide screen picture stretches more across than down: a hexagon the planner gave as equal
// sides came out flattened, its square a rectangle, and an arc from F no longer reached H (Windows, 1280 x 720,
// 2026-12-23). A figure is therefore found among the items (polygons and arcs, with the points, lines and short
// labels that sit on them) and its coordinates are rescaled about its centre so that one item unit is the same
// length across and down: the smaller of the two scales, so the figure shrinks as a whole into the room the planner
// gave it instead of being squeezed one way. Items on axes need nothing: axes use one unit both ways. A graph drawn by
// place (axes or two crossing strokes with a line on them) keeps its places: only its line and numbers were rescaled, and
// left the axes they belong to (macOS, 2026-12-26).

const fin = Number.isFinite;
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const short = (it) => typeof it.text === "string" && !/\n/.test(it.text) && [...it.text].length <= 8;

/** The item-space points an item covers, or null when it is not part of a figure. */
export function figurePoints(it) {
  if (!it || typeof it !== "object" || it.on === "axes" || it.q != null) return null;
  const r = fin(it.r) ? it.r : 0, at = fin(it.x) && fin(it.y) ? [it.x, it.y] : null;
  switch (it.type) {
    case "polygon":
      if (Array.isArray(it.points)) return it.points.filter(pair);
      return at && r ? [[at[0] - r, at[1] - r], [at[0] + r, at[1] + r]] : null;
    case "arc": case "angle":
      return at ? [at, ...[it.from, it.to].filter(pair), ...(r && !pair(it.from) ? [[at[0] - r, at[1] - r], [at[0] + r, at[1] + r]] : [])] : null;
    case "point": return at ? [at] : null;
    case "arrow": case "line": case "polyline":
      if (it.type === "arrow" && (it.text || it.snapped)) return null; // an arrow to printed words is no part of a figure
      return (it.type === "polyline" ? (Array.isArray(it.points) ? it.points : []) : [it.from, it.to]).filter(pair);
    case "circle": return at && !it.text && r ? [[at[0] - r, at[1] - r], [at[0] + r, at[1] + r]] : null;
    case "axes": return at ? [at] : null;
    case "text": case undefined: return at && short(it) ? [at] : null;
    default: return null;
  }
}

const boxOf = (pts) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const grow = (b) => { const m = 0.25 * Math.max(b.x1 - b.x0, b.y1 - b.y0) + 10; return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }; };
const meets = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
const inside = (p, b) => p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1;

/**
 * The figures among the items: [{items: Set of item indices, box: their item-space box}]. A figure starts at each
 * polygon, arc, angle or polyline of three or more corners; figures whose surroundings meet are one; points, lines, plain circles and short labels whose
 * every point lies in a figure's surroundings belong to it.
 */
export function figuresOf(items) {
  if (!Array.isArray(items)) return [];
  let groups = [];
  items.forEach((it, i) => {
    // A polyline of three or more corners is a shape too (a planner drew the hexagon as one, Mac 2026-12-24).
    const shape = it?.type === "polyline" && Array.isArray(it.points) && it.points.filter(pair).length >= 3;
    if (!shape && !["polygon", "arc", "angle"].includes(it?.type)) return;
    const pts = figurePoints(it);
    if (pts?.length) groups.push({ items: new Set([i]), box: boxOf(pts) });
  });
  for (const i of stems(items)) groups.push({ items: new Set([i]), box: boxOf(figurePoints(items[i])) });
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < groups.length && !merged; a++) for (let b = a + 1; b < groups.length && !merged; b++) {
      if (!meets(grow(groups[a].box), grow(groups[b].box))) continue;
      const A = groups[a], B = groups[b];
      groups = [...groups.filter((g) => g !== A && g !== B), { items: new Set([...A.items, ...B.items]), box: boxOf([[A.box.x0, A.box.y0], [A.box.x1, A.box.y1], [B.box.x0, B.box.y0], [B.box.x1, B.box.y1]]) }];
      merged = true;
    }
  }
  items.forEach((it, i) => {
    if (groups.some((g) => g.items.has(i))) return;
    const pts = figurePoints(it);
    const g = pts?.length && groups.find((f) => pts.every((p) => inside(p, grow(f.box))));
    if (g) g.items.add(i);
  });
  return groups;
}

// Long strokes that are the stem of a drawing made of strokes and points only (a falling ball's path with its marks): two
// or more other strokes or points stand by it. Known as no figure, its arrow was cut short where the working came near and
// a point was left alone above it (macOS, 2026-12-26).
const LONG = 100, BY = 40;
function stems(items) {
  const strokes = items.map((it, i) => ({ i, it, pts: ["line", "arrow", "point"].includes(it?.type) && !it.text ? figurePoints(it) : null })).filter((s) => s.pts?.length);
  return strokes.filter((s) => {
    if (s.pts.length !== 2 || Math.hypot(s.pts[1][0] - s.pts[0][0], s.pts[1][1] - s.pts[0][1]) < LONG) return false;
    const b = boxOf(s.pts), by = { x0: b.x0 - BY, y0: b.y0 - BY, x1: b.x1 + BY, y1: b.y1 + BY };
    return strokes.filter((o) => o !== s && o.pts.some((p) => inside(p, by))).length >= 2;
  }).map((s) => s.i);
}

// Is a figure a graph, or a drawing of strokes and points: places that mean values, not a shape with proportions?
const closed = (it) => { const p = (it.points ?? []).filter(pair); return it.closed === true || (p.length > 3 && Math.hypot(p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]) < 1e-6); };
function plotted(items, f) {
  const own = [...f.items].map((i) => items[i]), seg = (it) => (["line", "arrow"].includes(it.type) && pair(it.from) && pair(it.to) ? [Math.abs(it.to[0] - it.from[0]), Math.abs(it.to[1] - it.from[1])] : null);
  if (own.some((it) => it.type === "axes")) return true;
  if (own.some((it) => ["polygon", "arc", "angle", "circle"].includes(it.type) || (it.type === "polyline" && closed(it)))) return false;
  const d = own.map(seg).filter(Boolean), crossing = d.some(([x, y]) => x >= LONG && y < 2) && d.some(([x, y]) => y >= LONG && x < 2);
  return crossing || !own.some((it) => it.type === "polyline" && it.points.filter(pair).length > 3);
}

// The side vectors of a figure's shapes: polygons, and polylines of three or more sides.
export function shapeSides(items, f) {
  const out = [];
  for (const i of f.items) {
    const it = items[i];
    if (!["polygon", "polyline"].includes(it?.type) || !Array.isArray(it.points)) continue;
    const pts = it.points.filter(pair);
    if (it.type === "polygon" && pts.length > 2) pts.push(pts[0]);
    const sides = [];
    for (let k = 1; k < pts.length; k++) if (pts[k][0] !== pts[k - 1][0] || pts[k][1] !== pts[k - 1][1]) sides.push([pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]]);
    if (sides.length >= 3) out.push(sides);
  }
  return out;
}

/** How unequal a figure's sides are when units across count ax and down ay: the mean spread of each shape's sides. */
export function unevenness(shapes, ax, ay) {
  if (!shapes.length) return 0;
  let sum = 0;
  for (const sides of shapes) {
    const L = sides.map(([dx, dy]) => Math.hypot(dx * ax, dy * ay)), mean = L.reduce((a, b) => a + b, 0) / L.length;
    sum += Math.sqrt(L.reduce((a, b) => a + (b - mean) ** 2, 0) / L.length) / mean;
  }
  return sum / shapes.length;
}

/**
 * Items with every figure rescaled to one unit both ways, for a space whose item units differ across (nx) and down
 * (ny). Returns {items, figures}: a new list (the planner's own is kept for the dump), and the figures found.
 */
export function uniformFigures(items, sp) {
  const figures = figuresOf(items);
  if (!figures.length || !(sp?.nx > 0 && sp?.ny > 0) || Math.abs(sp.nx / sp.ny - 1) < 0.02) return { items, figures };
  const m = Math.min(sp.nx, sp.ny), fx = m / sp.nx, fy = m / sp.ny;
  const out = items.slice();
  for (const f of figures) {
    if (plotted(items, f)) continue;
    // A planner that already drew in screen proportions (a hexagon's sides equal only after the grid's stretch, Mac
    // 2026-12-24) keeps them: rescaling would stretch it the other way. Only clear cases: equal one way, not the other.
    const shapes = shapeSides(items, f);
    if (shapes.length && unevenness(shapes, sp.nx, sp.ny) < 0.06 && unevenness(shapes, 1, 1) > 0.12) continue;
    const cx = (f.box.x0 + f.box.x1) / 2, cy = (f.box.y0 + f.box.y1) / 2;
    const P = (p) => [cx + (p[0] - cx) * fx, cy + (p[1] - cy) * fy];
    for (const i of f.items) {
      const it = { ...items[i] };
      if (fin(it.x) && fin(it.y)) [it.x, it.y] = P([it.x, it.y]);
      for (const k of ["from", "to"]) if (pair(it[k])) it[k] = P(it[k]);
      if (Array.isArray(it.points)) it.points = it.points.map((p) => (pair(p) ? P(p) : p));
      // Lengths are laid out with the across scale (board.js L): one unit both ways is m.
      for (const k of ["r", "rx", "ry"]) if (fin(it[k])) it[k] *= fx;
      out[i] = it;
    }
  }
  return { items: out, figures };
}
