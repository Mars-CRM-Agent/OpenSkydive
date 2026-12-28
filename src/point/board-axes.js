// Axes items as planners actually write them, brought to the one shape board.js draws: {type: "axes", x, y, unit,
// xmin, xmax, ymin, ymax}. Windows voice runs on Mars-Live (2026-12-25) wrote the origin as {axes: {origin: [x, y]}},
// as xorigin/yorigin, or left out the ranges; the axes were refused ("x and y (the origin) are required") or the curve
// was cut down to the default -4..4 square, and the run still said the graph was drawn.
import { asksFunction, formulaOf } from "./formula.js";

const GRAPH_ITEM = "a function graph is one graph item, {type: \"graph\", xname, yname, points: [[x, y], ...] in the function's own values, label: its formula}, with no lines or places of your own: call mark_screen again drawn that way";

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

/** Items written as {type: X, X: {...}} ({type: "polyline", polyline: {points}}), spread to the top level (Mac voice
 * m33, 2026-12-25: the curve was refused, "points needs 2 or more", and the run still said the graph was drawn). */
// Shape types a planner may name by key alone: {polyline: {}, points: [...]} with no type drew nothing while its axes
// and formula label were drawn, and the run said the graph was done (Windows v33, 2026-12-25).
const SHAPES = ["line", "arrow", "underline", "polyline", "circle", "arc", "angle", "polygon", "rect", "point"];

export function flatItems(items) {
  if (!Array.isArray(items)) return items;
  // {type: "point", points: [[0, -4], [2, 0]]} is two points.
  return items.flatMap((it) => (it?.type === "point" && it.x == null && Array.isArray(it.points) && it.points.length && it.points.every((p) => Array.isArray(p) && fin(p[0]) && fin(p[1])) ? it.points.map(([x, y]) => { const { points, ...rest } = it; return { ...rest, x, y }; }) : [it])).map((it) => {
    if (it && typeof it === "object" && it.type == null) {
      const key = SHAPES.find((t) => it[t] && typeof it[t] === "object" && !Array.isArray(it[t]));
      if (key) it = { ...it, type: key };
      else if (Array.isArray(it.points) && it.text == null) it = { ...it, type: "polyline" };
    }
    const k = it && typeof it === "object" && typeof it.type === "string" && it.type !== "text" && it.type !== "axes" ? it[it.type] : null;
    if (!k || typeof k !== "object" || Array.isArray(k)) return it;
    const { [it.type]: _, ...rest } = it;
    return { ...rest, ...k, type: it.type };
  });
}

/** Axes written after the curve meant for them move ahead of it: "on: axes" means the axes drawn before (m33). */
export function axesFirst(items) {
  if (!Array.isArray(items)) return items;
  const a = items.findIndex((it) => it?.type === "axes"), c = items.findIndex((it) => it?.on === "axes");
  if (a < 0 || c < 0 || a < c) return items;
  const out = items.slice();
  const [ax] = out.splice(a, 1);
  out.splice(c, 0, ax);
  return out;
}

/** A stroke cut at the ranges of its axes: a line through (-1.5, -7) and (3.5, 3) on axes from -5 to 1 was left out whole, and the run said the graph was done (macOS, 2026-12-27). */
export function clipTo(points, { xmin, xmax, ymin, ymax }) {
  const out = [], put = (p) => { const l = out.at(-1); if (!l || Math.abs(l[0] - p[0]) > 1e-9 || Math.abs(l[1] - p[1]) > 1e-9) out.push(p); };
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]], dx = b[0] - a[0], dy = b[1] - a[1];
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, a[0] - xmin], [dx, xmax - a[0]], [-dy, a[1] - ymin], [dy, ymax - a[1]]]) {
      if (Math.abs(p) < 1e-12) { if (q < -1e-6) t0 = 2; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
    }
    if (t0 > t1 + 1e-9) continue;
    put(t0 > 0 ? [a[0] + dx * t0, a[1] + dy * t0] : a); put(t1 < 1 ? [a[0] + dx * t1, a[1] + dy * t1] : b);
  }
  return out;
}

/** A live planner's places are on a 0-1000 grid (picture.js), the unit of its axes is not: it stays pixels of the picture,
 * as mark_screen says. Read on the grid, a graph came out half as large again, over the browser's toolbar (Mac, 2026-12-26). */
export const pixelUnits = (items, look) => (look?.norm === "live" && Array.isArray(items) ? items.map((it) => (it?.type === "axes" ? { ...it, unit: ((it.unit > 0 ? it.unit : 30) * 1000) / look.image.width } : it)) : items);

/** The place of a drawing that is one graph and nothing else, in picture pixels, or null. */
export function graphBox(items, look) {
  const list = axesItems(axesFirst(flatItems(items))), ax = list?.[0], X = look.norm ? look.image.width / 1000 : 1, Y = look.norm ? look.image.height / 1000 : 1;
  if (ax?.type !== "axes" || !fin(ax.x) || !fin(ax.y) || !list.slice(1).every((it) => it?.on === "axes")) return null;
  const { unit } = pixelUnits([ax], look)[0], u = (unit > 0 ? unit : 30) * X, { xmin = -4, xmax = 4, ymin = -4, ymax = 4 } = ax, m = 24;
  return { x: ax.x * X + xmin * u - m, y: ax.y * Y - ymax * u - m, w: (xmax - xmin) * u + 2 * m, h: (ymax - ymin) * u + 2 * m };
}

// Two strokes 300 or more long that meet are axes wherever they meet: an L of 800 by 800 with a curve stood as a graph
// of cos x drawn by hand, and the run said it was drawn (Windows, 2026-12-28).
const long = (s) => Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) >= 300;
const meets = (h, v) => { const t = Math.max(12, Math.abs(h[0][0] - h[1][0]) * 0.05), x = v[0][0], y = h[0][1]; return x >= Math.min(h[0][0], h[1][0]) - t && x <= Math.max(h[0][0], h[1][0]) + t && y >= Math.min(v[0][1], v[1][1]) - t && y <= Math.max(v[0][1], v[1][1]) + t; };
const seg = (it) => (it && (it.type === "line" || it.type === "arrow") && Array.isArray(it.from) && Array.isArray(it.to) ? [it.from, it.to] : null);
const crosses = (h, v) => {
  const [hx0, hx1] = [Math.min(h[0][0], h[1][0]), Math.max(h[0][0], h[1][0])], [vy0, vy1] = [Math.min(v[0][1], v[1][1]), Math.max(v[0][1], v[1][1])];
  const x = v[0][0], y = h[0][1], m = 0.15;
  return x > hx0 + (hx1 - hx0) * m && x < hx1 - (hx1 - hx0) * m && y > vy0 + (vy1 - vy0) * m && y < vy1 - (vy1 - vy0) * m;
};

/** Fixes for a function graph drawn another way: axes as two crossing lines with a curve in pixels (it came out upside
 * down, with no formula, Mac voice m33), or axes and a curve with no formula beside them. */
// A graph drawn by hand (two crossing lines and a pixel curve) is refused before anything shows: drawn first and
// only asked to be fixed, the planner ended the run with the curve upside down on screen (Mac m35, 2026-12-25).
// Axes meeting at a corner (an L, the first quadrant) count too when the drawing names them x and y or the request
// names a function: a log curve in pixels over an L stood upside down and the run said it was drawn (2026-12-28).
export function handGraph(items, said = "") {
  if (!Array.isArray(items) || items.some((it) => it?.type === "axes")) return "";
  // A function asked for and only a curve of screen places, with no graph: drawn, it stood alone without axes or a
  // formula one could read (a log curve, macOS, 2026-12-28).
  const graph = items.some((it) => it?.type === "graph" || (it?.graph && typeof it.graph === "object"));
  if (asksFunction(said) && !graph && items.some((it) => it?.type === "polyline" && it.on !== "axes" && Array.isArray(it.points) && it.points.length >= 8)) return GRAPH_ITEM;
  const curve = items.some((it) => it?.type === "polyline" && it.on !== "axes" && Array.isArray(it.points) && it.points.length >= 8);
  const segs = items.map(seg).filter(Boolean);
  const hs = segs.filter((s) => Math.abs(s[0][1] - s[1][1]) < 1e-6), vs = segs.filter((s) => Math.abs(s[0][0] - s[1][0]) < 1e-6);
  const named = items.filter((it) => /^\s*[xy]\s*$/i.test(String(it?.text ?? ""))).length >= 2 || !!formulaOf("", said);
  return curve && hs.some((h) => vs.some((v) => crosses(h, v) || ((named || (long(h) && long(v))) && meets(h, v))))
    ? GRAPH_ITEM
    : "";
}

export function graphNotes(items) {
  if (!Array.isArray(items)) return [];
  // Axes and a formula with no curve on them is a graph left out (Mac m36: the curve item carried no type).
  const onAxes = (t) => items.some((it) => it?.type === t && it.on === "axes");
  if (items.some((it) => it?.type === "axes") && items.some((it) => (it?.type ?? "text") === "text" && it.on === "axes") && !onAxes("polyline") && !onAxes("line"))
    return ["the graph has no curve: add it as an item with type \"polyline\", on: \"axes\" and its points in maths units"];
  if (items.some((it) => it?.type === "axes") && items.some((it) => it?.type === "polyline" && it.on === "axes") && !items.some((it) => (it?.type ?? "text") === "text" && it.on === "axes"))
    return ["the graph has no formula beside it: add a text item with on: \"axes\" next to the curve naming it (y = x^2)"];
  return [];
}

