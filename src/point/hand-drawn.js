// Figures a planner drew stroke by stroke although it could give their data (data-items.js). A graph whose axes, line and
// numbers all say what they stand for is read back into its data; anything else that looks like a graph or a row of
// places goes back once for it. Placed by hand, the numbers and the line did not agree (0.5 s as wide as 1 s) and an
// axis ran through the question (macOS, 2026-12-26).
import { flatItems } from "./board-axes.js";
import { dataItem, isData, replaced } from "./data-items.js";
import { textWidth } from "./board.js";

const fin = Number.isFinite, LONG = 90;
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const seg = (it, i) => (["line", "arrow"].includes(it?.type) && it.on !== "axes" && !it.text && pair(it.from) && pair(it.to) ? { it, i, a: it.from, b: it.to, dx: Math.abs(it.to[0] - it.from[0]), dy: Math.abs(it.to[1] - it.from[1]) } : null);
const near = (p, s, m) => { const [ax, ay] = s.a, [bx, by] = s.b, l = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / l)); return Math.hypot(p[0] - ax - t * (bx - ax), p[1] - ay - t * (by - ay)) <= m; };
const span = (s, k) => [Math.min(s.a[k], s.b[k]), Math.max(s.a[k], s.b[k])];

// Two long strokes, one level and one upright, that meet or cross, with a slanting line between them: a graph's axes.
function axesOf(list) {
  const segs = list.map(seg).filter(Boolean), level = segs.filter((s) => s.dx >= LONG && s.dy <= 4), upright = segs.filter((s) => s.dy >= LONG && s.dx <= 4);
  for (const h of level) for (const v of upright) {
    if (h.it.type !== "arrow" && v.it.type !== "arrow") continue;
    const [x0, x1] = span(h, 0), [y0, y1] = span(v, 1), ox = v.a[0], oy = h.a[1];
    if (ox < x0 - 24 || ox > x1 + 24 || oy < y0 - 24 || oy > y1 + 24) continue;
    const box = [Math.min(x0, ox) - 20, x1 + 20, y0 - 20, Math.max(y1, oy) + 20], inBox = (q) => q[0] >= box[0] && q[0] <= box[1] && q[1] >= box[2] && q[1] <= box[3];
    const lines = list.map((it, i) => ({ i, it, p: it?.type === "polyline" && it.on !== "axes" ? it.points?.filter(pair) ?? [] : i !== h.i && i !== v.i && it?.type === "line" && !it.dashed && seg(it, i) ? [it.from, it.to] : [] })).filter((l) => l.p.length > 1 && l.p.every(inBox));
    const slanted = lines.filter((l) => l.p.some((q, i) => i && Math.abs(q[0] - l.p[i - 1][0]) > 8 && Math.abs(q[1] - l.p[i - 1][1]) > 8));
    if (slanted.length) return { h, v, ox, oy, box, inBox, lines, slanted };
  }
  return null;
}

const NUMBER = /^\s*([-−]?\d+(?:\.\d+)?)\s*(?:[a-zA-Z/°℃%²]{0,6})\s*$/;

/**
 * Items with a graph drawn by hand as its data, when every corner of its line has its number beside each axis (or lies on
 * the axis). norm: the grid the planner writes on ("live": 0 to 1000 both ways, letters in picture pixels).
 */
export function graphFromHand(items, look) {
  if (!Array.isArray(items) || items.some(isData) || items.some((it) => ["axes", "polygon", "arc", "angle"].includes(it?.type))) return items;
  const g = axesOf(items);
  if (!g) return items;
  const kx = look?.norm ? 1000 / look.image.width : 1, ky = look?.norm ? 1000 / look.image.height : 1, { ox, oy } = g;
  const texts = items.map((it, i) => ({ it, i, t: String(it?.text ?? "").trim() })).filter(({ it, t }) => (it?.type ?? "text") === "text" && t && !/\n/.test(t) && fin(it.x) && fin(it.y)).map((q) => { const z = fin(q.it.size) ? q.it.size : 16; return { ...q, x: q.it.x + (textWidth(q.t, z) / 2) * kx, y: q.it.y + z * 0.65 * ky }; });
  const numbers = texts.map((q) => ({ ...q, v: NUMBER.exec(q.t) })).filter((q) => q.v).map((q) => ({ ...q, v: Number(q.v[1].replace("−", "-")) }));
  const below = numbers.filter((q) => q.y > oy && q.y < oy + 70 && q.x > ox - 20), beside = numbers.filter((q) => q.x < ox && q.x > ox - 90 && q.y < oy + 20 && !below.includes(q));
  const nearest = (list, k, p, m) => list.filter((q) => Math.abs(q[k] - p) <= m).sort((a, b) => Math.abs(a[k] - p) - Math.abs(b[k] - p))[0];
  const used = new Set([g.h.i, g.v.i]);
  const value = (q) => {
    const nx = Math.abs(q[0] - ox) <= 12 ? null : nearest(below, "x", q[0], 38), ny = Math.abs(q[1] - oy) <= 12 ? null : nearest(beside, "y", q[1], 32);
    if (nx === undefined || ny === undefined) return null;
    for (const n of [nx, ny]) if (n) used.add(n.i);
    return [nx?.v ?? 0, ny?.v ?? 0];
  };
  // A stroke from a corner straight to an axis is a guide, not the line.
  const corners = g.slanted.flatMap((l) => l.p), guide = (l) => l.p.length === 2 && !g.slanted.includes(l) && l.p.some((p) => Math.abs(p[0] - ox) <= 12 || Math.abs(p[1] - oy) <= 12) && l.p.some((p) => corners.some((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) <= 12)) && !l.p.every((p) => Math.abs(p[1] - corners[0][1]) <= 4);
  const lines = [];
  for (const l of g.lines) {
    used.add(l.i);
    if (guide(l)) continue;
    if (l.p.length > 8) return items;
    const p = l.p.map(value);
    if (p.some((q) => !q)) return items;
    const last = lines.at(-1);
    if (last && String(last.points.at(-1)) === String(p[0])) last.points.push(...p.slice(1)); else lines.push({ points: p, color: l.it.color });
  }
  const rising = (l) => l.points.every((p, i) => !i || p[0] >= l.points[i - 1][0]);
  if (!lines.length || !lines.every((l) => rising(l) && new Set(l.points.map(String)).size === l.points.length)) return items;
  // Names: on the arrows, or the words by their ends. Other short words by a corner are that corner's.
  const right = Math.max(g.h.a[0], g.h.b[0]), top = Math.min(g.v.a[1], g.v.b[1]), left = texts.filter((q) => !numbers.some((n) => n.i === q.i) && [...q.t].length <= 12);
  const name = (s, x, y) => { if (s.it.label) return s.it.label; const q = left.filter((o) => !used.has(o.i) && Math.hypot(o.x - x, o.y - y) <= 75).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]; if (q) used.add(q.i); return q?.t; };
  const xname = name(g.h, right, oy), yname = name(g.v, ox, top), marks = [];
  for (const l of g.lines) l.p.forEach((c) => { const q = left.find((o) => !used.has(o.i) && !/图|圖|graph/i.test(o.t) && Math.hypot(o.x - c[0], o.y - c[1]) <= 60), v = q && value(c); if (v) { used.add(q.i); marks.push({ x: v[0], y: v[1], label: q.t }); } });
  // What else belongs to the hand-drawn graph: its O, its title, spare numbers, points on the line, guides.
  items.forEach((it, i) => {
    const t = texts.find((q) => q.i === i), s = seg(it, i);
    if (t && g.inBox([t.x, t.y]) && (/^[O0]$/.test(t.t) || /图|圖|graph/i.test(t.t) || numbers.some((n) => n.i === i))) used.add(i);
    if ((it?.type === "point" || (it?.type === "circle" && !it.text)) && pair([it.x, it.y]) && g.inBox([it.x, it.y])) used.add(i);
    if (s && it.dashed && g.inBox(s.a) && g.inBox(s.b)) used.add(i);
  });
  const made = dataItem({ type: "graph", xname, yname, lines, marks }).item;
  return made ? replaced(items, used, g.h.i, made) : items;
}

/**
 * Why strokes that are a graph or a row of places drawn by hand go back for its data, or "". back: it went back once
 * already; then only axes or a row without values do, since they say nothing (macOS, 2026-12-26).
 */
export function drawnByHand(items, { back = false } = {}) {
  if (!Array.isArray(items) || items.some(isData) || items.some((it) => ["polygon", "arc", "angle"].includes(it?.type))) return "";
  const list = flatItems(items), segs = list.map(seg).filter(Boolean), again = "Call mark_screen again with every item.";
  // Axes with nothing on them, their line drawn beside them in places of the picture: its values are nowhere.
  const bare = list.some((it) => it?.type === "axes") && !list.some((it) => it?.on === "axes" && it.type !== "axes" && it.type !== "text"), loose = bare && list.some((it) => it?.type === "polyline" && it.points?.length > 2);
  if (list.some((it) => it?.type === "axes") && !loose) return "";
  if (loose || (!back && axesOf(list))) return `a graph is one item of its data, {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...] in the values of the quantities}, with no arrows, lines, numbers or coordinates of your own. ${again}`;
  const rows = segs.filter((s) => Math.hypot(s.dx, s.dy) >= LONG && (s.dx <= 4 || s.dy <= 4)).some((s) => {
    const dots = list.filter((it) => (it?.type === "point" || (it?.type === "circle" && !it.text)) && pair([it.x, it.y]) && near([it.x, it.y], s, 14)).length;
    const ticks = segs.filter((t) => t !== s && Math.hypot(t.dx, t.dy) < LONG && (s.dx <= 4 ? t.dy <= 4 : t.dx <= 4) && [t.a, t.b].some((p) => near(p, s, 20))).length;
    const said = list.filter((it) => (it?.type ?? "text") === "text" && /\d/.test(String(it.text ?? "")) && !/\n|\\n/.test(it.text) && pair([it.x, it.y]) && near([it.x, it.y], s, 140)).length;
    return dots + ticks >= 3 && !(back && said >= 2);
  });
  return rows ? `places along a path are one item of their values, {type: "track", dir: "down", "up" or "right", unit, stops: [{at: value, label}, ...], spans: [{from, to, label}]}, with no lines, points or coordinates of your own. ${again}` : "";
}

const ASKS = /(?:画|畫|作|绘|繪|配)[^。！？!?]{0,16}(?:示意图|示意圖|图像|圖像|曲线图|曲線圖|受力图|受力圖|数轴|數軸|草图|草圖|[-–—]\s*[a-z]\s*[图圖])|\b(?:draw|sketch|plot)\b[^.!?]{0,40}\b(?:diagram|graph|chart|figure|number line)\b/i;
const FIGURE = ["polygon", "arc", "angle", "axes", "graph", "track"];

/** Why working without the figure that was asked for goes back, or "": one bare arrow through the text was all of a "diagram" (macOS, 2026-12-27). */
export function figureMissing(items, said = "") {
  if (!Array.isArray(items) || !ASKS.test(said) || items.some((it) => FIGURE.includes(it?.type))) return "";
  const strokes = items.filter((it) => ["line", "arrow", "polyline", "point", "circle", "rect"].includes(it?.type) && !it.text);
  if (strokes.length > 2 || !items.some((it) => (it?.type ?? "text") === "text" && String(it?.text ?? "").split(/\n|\\n/).filter((l) => l.trim()).length >= 3)) return "";
  return `the user asked for a figure too, and your items hold none that says anything. A graph is one item {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...]}; places on a way (a fall, a throw, a number line) are one item {type: "track", dir: "down", "up" or "right", unit, stops: [{at: value, label}, ...], spans: [{from, to, label}]}. Call mark_screen again with every item.`;
}
