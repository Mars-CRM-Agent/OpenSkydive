// Axes items as planners actually write them, brought to the one shape board.js draws: {type: "axes", x, y, unit,
// xmin, xmax, ymin, ymax}. Windows voice runs on Mars-Live (2026-12-25) wrote the origin as {axes: {origin: [x, y]}},
// as xorigin/yorigin, or left out the ranges; the axes were refused ("x and y (the origin) are required") or the curve
// was cut down to the default -4..4 square, and the run still said the graph was drawn.

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v) => (fin(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(+v) ? +v : undefined);

/** One axes item with its origin and ranges at the top level. */
function flatAxes(it) {
  const inner = it.axes && typeof it.axes === "object" && !Array.isArray(it.axes) ? it.axes : {};
  const a = { ...inner, ...it };
  delete a.axes;
  const o = Array.isArray(a.origin) ? a.origin : a.origin && typeof a.origin === "object" ? [a.origin.x, a.origin.y] : null;
  const x = num(a.x) ?? num(o?.[0]) ?? num(a.xorigin) ?? num(a.originX) ?? num(a.ox);
  const y = num(a.y) ?? num(o?.[1]) ?? num(a.yorigin) ?? num(a.originY) ?? num(a.oy);
  const out = { ...a, type: "axes" };
  if (x !== undefined) out.x = x;
  if (y !== undefined) out.y = y;
  for (const k of ["unit", "xmin", "xmax", "ymin", "ymax"]) if (num(a[k]) !== undefined) out[k] = num(a[k]);
  if (out.unit === undefined && num(a.scale) !== undefined) out.unit = num(a.scale);
  return out;
}

/** Ranges an axes item left out, from the curve points drawn on it, so the curve is never cut away. */
function fillRanges(ax, curves) {
  const pts = curves.flatMap((c) => (Array.isArray(c.points) ? c.points : [])).filter((p) => Array.isArray(p) && fin(p[0]) && fin(p[1]));
  if (!pts.length) return ax;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = (lo, hi, side) => (side < 0 ? Math.min(-1, Math.floor(lo) - 1) : Math.max(1, Math.ceil(hi) + 1));
  const out = { ...ax };
  if (out.xmin === undefined) out.xmin = pad(Math.min(...xs), 0, -1);
  if (out.xmax === undefined) out.xmax = pad(0, Math.max(...xs), 1);
  if (out.ymin === undefined) out.ymin = pad(Math.min(...ys), 0, -1);
  if (out.ymax === undefined) out.ymax = pad(0, Math.max(...ys), 1);
  return out;
}

/** Items with every axes item normalized; a curve after axes with no `on` is taken to be on them. */
export function axesItems(items) {
  if (!Array.isArray(items)) return items;
  const out = items.map((it) => (it && typeof it === "object" && (it.type === "axes" || (it.type == null && it.axes && typeof it.axes === "object")) ? flatAxes(it) : it));
  for (let i = 0; i < out.length; i++) {
    if (out[i]?.type !== "axes") continue;
    let j = i + 1;
    const curves = [];
    for (; j < out.length && out[j]?.type !== "axes"; j++) {
      const c = out[j];
      if (c?.type === "polyline" && c.on == null && Array.isArray(c.points) && c.points.every((p) => Array.isArray(p) && Math.abs(p[0]) <= 50 && Math.abs(p[1]) <= 50)) out[j] = { ...c, on: "axes" };
      if (out[j]?.type === "polyline" && out[j].on === "axes") curves.push(out[j]);
    }
    out[i] = fillRanges(out[i], curves);
  }
  return out;
}
