// Figures a planner drew stroke by stroke although it could give their data (data-items.js). A graph whose axes, line and
// numbers all say what they stand for is read back into its data; anything else that looks like a graph or a row of
// places goes back once for it. Placed by hand, the numbers and the line did not agree (0.5 s as wide as 1 s) and an
// axis ran through the question (macOS, 2026-12-26).
import { flatItems } from "./board-axes.js";
import { axesAlone } from "./fold-axes.js";
import { dataItem, isData, replaced } from "./data-items.js";
import { textWidth } from "./board.js";
import { mathText } from "./mathtext.js";
import { column, timesOf, wayOf } from "./hand-path.js";

const fin = Number.isFinite, LONG = 90;
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const two = (it) => (it?.type === "polyline" && it.points?.length === 2 ? { ...it, type: "line", from: it.points[0], to: it.points[1] } : it); // a polyline of two points is a line
export const seg = (it0, i) => segOf(two(it0), i);
const segOf = (it, i) => (["line", "arrow"].includes(it?.type) && it.on !== "axes" && !it.text && pair(it.from) && pair(it.to) ? { it, i, a: it.from, b: it.to, dx: Math.abs(it.to[0] - it.from[0]), dy: Math.abs(it.to[1] - it.from[1]) } : null);
export const near = (p, s, m) => { const [ax, ay] = s.a, [bx, by] = s.b, l = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / l)); return Math.hypot(p[0] - ax - t * (bx - ax), p[1] - ay - t * (by - ay)) <= m; };
const span = (s, k) => [Math.min(s.a[k], s.b[k]), Math.max(s.a[k], s.b[k])];

const NUMBER = /^\s*([-−]?\d+(?:\.\d+)?)\s*(?:[a-zA-Z/°℃%²]{0,6})\s*$/;

const NAMED = /^\s*[^\d\s(（/=]{0,6}\s*[a-zA-Z]\s*[(（/]\s*[a-zA-Z℃°²³/%]{1,6}\s*[)）]?\s*$/; // an axis's name, "T/℃"
const sameAxis = (name, t) => { const head = (v) => String(v).split(/[(（/]/)[0].trim().toLowerCase(); return head(name) === head(t); };
// Two long strokes, one level and one upright, that meet or cross, with a slanting line between them: a graph's axes.
function axesOf(list) {
  const segs = list.map(seg).filter(Boolean), numbers = list.filter((it) => (it?.type ?? "text") === "text" && (NUMBER.test(String(it?.text ?? "")) || NAMED.test(String(it?.text ?? "")) || /^\s*(?:[xyO]|[(（]\s*[-−]?[\d.]+\s*[,，]\s*[-−]?[\d.]+\s*[)）])\s*$/.test(String(it?.text ?? "")))).length, long = (s) => (s.it.type === "arrow" || numbers > 2 ? 45 : LONG) /* an upright line 50 high with its numbers (macOS, 2026-12-27) */, level = segs.filter((s) => s.dx >= long(s) && s.dy <= 4), upright = segs.filter((s) => s.dy >= long(s) && s.dx <= 4); // an axis 70 high was none (macOS, 2026-12-27)
  // An arrow is the axis before a line, a long line before a short one, of short ones the leftmost: a guide 60 high is not.
  const rank = (s, d) => (s.it.type === "arrow" ? 0 : d >= LONG ? 1 : 2);
  level.sort((a, b) => rank(a, a.dx) - rank(b, b.dx));
  upright.sort((a, b) => rank(a, a.dy) - rank(b, b.dy) || (rank(a, a.dy) === 2 ? a.a[0] - b.a[0] : 0));
  for (const h of level) for (const v of upright) {
    if (h.it.type !== "arrow" && v.it.type !== "arrow" && numbers < 2) continue; // plain lines with numbers by them are axes too (macOS, 2026-12-27)
    const [x0, x1] = span(h, 0), [y0, y1] = span(v, 1), ox = v.a[0], oy = h.a[1];
    if (ox < x0 - 24 || ox > x1 + 24 || oy < y0 - 24 || oy > y1 + 24) continue;
    const box = [Math.min(x0, ox) - 20, x1 + 40 /* a line ran 31 past the arrow (macOS, 2026-12-27) */, y0 - 20, Math.max(y1, oy) + 20], inBox = (q) => q[0] >= box[0] && q[0] <= box[1] && q[1] >= box[2] && q[1] <= box[3];
    const lines = list.map((it, i) => ({ i, it, p: i !== h.i && i !== v.i && it?.type === "polyline" && it.on !== "axes" ? it.points?.filter(pair) ?? [] : i !== h.i && i !== v.i && it?.type === "line" && !it.dashed && seg(it, i) ? [it.from, it.to] : [] })).filter((l) => l.p.length > 1 && l.p.every(inBox));
    // The two axes drawn once more as one bent line, [[400, 450], [400, 750], [800, 750]], are no line of the graph (macOS, 2026-12-27).
    const frame = lines.filter((l) => l.it.type === "polyline" && l.p.every((q) => Math.abs(q[0] - ox) <= 8 || Math.abs(q[1] - oy) <= 8) && l.p.some((q, i) => i && Math.abs(q[0] - l.p[i - 1][0]) <= 4 && Math.abs(q[1] - l.p[i - 1][1]) >= 45) && l.p.every((q, i) => !i || Math.abs(q[0] - l.p[i - 1][0]) <= 4 || Math.abs(q[1] - l.p[i - 1][1]) <= 4));
    const slanted = lines.filter((l) => l.p.some((q, i) => i && Math.abs(q[0] - l.p[i - 1][0]) > 8 && Math.abs(q[1] - l.p[i - 1][1]) > 8));
    if (slanted.length) return { h, v, ox, oy, box, inBox, lines: lines.filter((l) => !frame.includes(l)), frame: frame.map((l) => l.i), slanted, numbers: list.filter((it) => (it?.type ?? "text") === "text" && NUMBER.test(String(it?.text ?? ""))).length };
  }
  return null;
}

// Axes given as the two lines of a graph, in places of the picture.
const cross = (g) => g?.type === "graph" && g.lines?.length === 2 && g.lines.every((l) => l.points.length === 2) && [0, 1].every((i) => g.lines.some((l) => l.points[0][i] === l.points[1][i]));

// A line whose every corner has its values written by it, "(10, 2)", is a graph of those values (macOS, 2026-12-27); null when it is not.
function graphFromPairs(items) {
  const at = items.findIndex((it) => it?.type === "polyline" && it.on !== "axes" && it.points?.length >= 3 && it.points.every(pair)), used = new Set([at]);
  if (at < 0 || items.some((it) => isData(it) && !cross(it))) return null;
  const said = items.map((it, i) => ({ i, it, v: /^\s*[(（]\s*([-−]?\d+(?:\.\d+)?)\s*[,，]\s*([-−]?\d+(?:\.\d+)?)\s*[)）]\s*$/.exec(String(it?.label ?? it?.text ?? "")) })).filter((q) => q.v && pair([q.it.x, q.it.y]));
  const points = items[at].points.map((p) => { const q = said.filter((o) => Math.hypot(o.it.x - p[0], o.it.y - p[1]) <= (o.it.type === "point" ? 12 : 60)).sort((a, b) => Math.hypot(a.it.x - p[0], a.it.y - p[1]) - Math.hypot(b.it.x - p[0], b.it.y - p[1]))[0]; if (q) used.add(q.i); return q && [1, 2].map((n) => Number(q.v[n].replace("−", "-"))); });
  if (points.some((p) => !p) || new Set(points.map(String)).size < points.length || points.some((p, i) => i && p[0] < points[i - 1][0])) return null;
  const axes = items.find((it) => isData(it)), named = (i) => axes?.lines.find((l) => l.points[0][i] === l.points[1][i])?.label;
  if (axes) used.add(items.indexOf(axes));
  const strokes = axesOf(items);
  if (strokes) used.add(strokes.h.i).add(strokes.v.i);
  const made = dataItem({ type: "graph", xname: named(1) ?? strokes?.h.it.label, yname: named(0) ?? strokes?.v.it.label, lines: [{ points, color: items[at].color }] }).item;
  return made ? replaced(items, used, at, made) : null;
}

/** A line of a few small numbers, [[0, -4], [2, 0]], where a graph was asked for is given in its values: in places of the picture it was a speck in the corner (macOS, 2026-12-27). */
export function graphFromValues(items, said = "") {
  const ends = (it) => (it?.on === "axes" ? null : it?.type === "polyline" ? it.points : it?.type === "line" ? [it.from, it.to] : null);
  const lines = items.filter((it) => ends(it)?.length >= 2 && ends(it).every((p) => pair(p) && Math.max(Math.abs(p[0]), Math.abs(p[1])) <= 60));
  if (!lines.length || !ASKS.test(said) || /受力|力的|\bforces?\b/i.test(said) || items.some((it) => isData(it) || FIGURE.includes(it?.type) || (ends(it) && !lines.includes(it)))) return items;
  const made = dataItem({ type: "graph", lines: lines.map((l) => ({ points: ends(l), label: l.label ?? l.text, color: l.color })) }).item, at = items.indexOf(lines[0]);
  return made ? replaced(items, new Set(lines.map((l) => items.indexOf(l))), at, made) : items;
}

/**
 * Items with a graph drawn by hand as its data, when every corner of its line has its number beside each axis (or lies on
 * the axis). norm: the grid the planner writes on ("live": 0 to 1000 both ways, letters in picture pixels).
 */
export function graphFromHand(items, look) {
  if (!Array.isArray(items)) return items;
  const read = graphFromPairs(items);
  if (read) return read;
  if (items.some(isData) || items.some((it) => ["axes", "polygon", "arc", "angle"].includes(it?.type))) return items;
  const g = axesOf(items);
  if (!g) return items;
  const kx = look?.norm ? 1000 / look.image.width : 1, ky = look?.norm ? 1000 / look.image.height : 1, { ox, oy } = g;
  const texts = items.map((it, i) => ({ it, i, t: String(it?.text ?? "").trim() })).filter(({ it, t }) => (it?.type ?? "text") === "text" && t && !/\n/.test(t) && fin(it.x) && fin(it.y)).map((q) => { const z = fin(q.it.size) ? q.it.size : 16; return { ...q, x: q.it.x + (textWidth(q.t, z) / 2) * kx, y: q.it.y + z * 0.65 * ky }; });
  const numbers = texts.map((q) => ({ ...q, v: NUMBER.exec(q.t) })).filter((q) => q.v).map((q) => ({ ...q, v: Number(q.v[1].replace("−", "-")) }));
  const below = numbers.filter((q) => q.y > oy && q.y < oy + 70 && q.x > ox - 20), beside = numbers.filter((q) => q.x < ox && q.x > ox - 90 && q.y < oy + 20 && !below.includes(q));
  const nearest = (list, k, p, m) => list.filter((q) => Math.abs(q[k] - p) <= m).sort((a, b) => Math.abs(a[k] - p) - Math.abs(b[k] - p))[0];
  const used = new Set([g.h.i, g.v.i, ...g.frame]);
  const value = (q) => {
    // Up to 24 off an axis, with no number of its own there, is on it: a line ended 20 above it (macOS, 2026-12-27).
    const on = (d, n) => (d <= 12 ? null : n ?? (d <= 24 ? null : undefined)), nx = on(Math.abs(q[0] - ox), nearest(below, "x", q[0], 38)), ny = on(Math.abs(q[1] - oy), nearest(beside, "y", q[1], 32));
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
  // A line given whole and in its pieces is one line.
  const has = (o, l) => o.points.some((_, i) => l.points.every((p, j) => String(o.points[i + j]) === String(p)));
  for (let i = lines.length - 1; i >= 0; i--) if (lines.some((o, j) => j !== i && has(o, lines[i]) && (o.points.length > lines[i].points.length || j < i))) lines.splice(i, 1);
  const rising = (l) => l.points.every((p, i) => !i || p[0] >= l.points[i - 1][0]);
  if (!lines.length || !lines.every((l) => rising(l) && new Set(l.points.map(String)).size === l.points.length)) return items;
  // Names: on the arrows, or the words by their ends. Other short words by a corner are that corner's.
  const right = Math.max(g.h.a[0], g.h.b[0]), top = Math.min(g.v.a[1], g.v.b[1]), left = texts.filter((q) => !numbers.some((n) => n.i === q.i) && [...q.t].length <= 12);
  // An axis with a name of its own and its name with the unit written by its end, "v" and "v/(m/s)", has the second (macOS, 2026-12-27).
  const name = (s, x, y) => { const own = s.it.label, q = left.filter((o) => !used.has(o.i) && !/^[O0o]$/.test(o.t) && Math.hypot(o.x - x, o.y - y) <= 75 && (!own || sameAxis(own, o.t))).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]; if (q) used.add(q.i); return q?.t ?? own; };
  const xname = name(g.h, right, oy), yname = name(g.v, ox, top), marks = [];
  for (const l of g.lines) l.p.forEach((c) => { const q = left.find((o) => !used.has(o.i) && !/图|圖|graph|^[O0o]$/i.test(o.t) && Math.hypot(o.x - c[0], o.y - c[1]) <= 60), v = q && value(c); if (v) { used.add(q.i); marks.push({ x: v[0], y: v[1], label: q.t }); } });
  // What else belongs to the hand-drawn graph: its O, its title, spare numbers, points on the line, guides.
  items.forEach((it, i) => {
    const t = texts.find((q) => q.i === i), s = seg(it, i);
    if (t && /^[O0o]$/.test(t.t) && Math.hypot(t.x - ox, t.y - oy) <= 60) used.add(i);
    if (t && g.inBox([t.x, t.y]) && (/^[O0]$/.test(t.t) || /图|圖|graph/i.test(t.t) || numbers.some((n) => n.i === i))) used.add(i);
    if ((it?.type === "point" || (it?.type === "circle" && !it.text)) && pair([it.x, it.y]) && g.inBox([it.x, it.y])) used.add(i);
    if (s && it.dashed && g.inBox(s.a) && g.inBox(s.b)) used.add(i);
  });
  const made = dataItem({ type: "graph", xname, yname, lines, marks }).item;
  return made ? replaced(items, used, g.h.i, made) : items;
}

const GRAPH = 'a graph is one item of its data, {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...] in the values of the quantities}, with no arrows, lines, numbers or coordinates of your own. Call mark_screen again with every item.';

/**
 * Items with a number line drawn by hand as its data: a level line with three or more numbers along it, "A(-3)", "0", "B(5)", at
 * distances that fit their values (macOS, 2026-12-27).
 */
export function trackFromHand(items) {
  if (!Array.isArray(items) || items.some(isData) || items.some((it) => FIGURE.includes(it?.type))) return items;
  const level = items.map(seg).filter((s) => s && s.dx >= LONG && s.dy <= 4);
  if (level.length !== 1 || items.map(seg).some((s) => s && s.dy >= LONG)) return items;
  const line = level[0], y = line.a[1], [x0, x1] = span(line, 0), used = new Set([line.i]), stops = [];
  items.forEach((it, i) => {
    if ((it?.type ?? "text") !== "text" || !pair([it.x, it.y]) || Math.abs(it.y - y) > 70 || it.x < x0 - 30 || it.x > x1 + 30) return;
    const t = String(it.text ?? "").trim(), m = /^([^\d(（\n]{0,8}?)\s*[(（]\s*([-−]?\d+(?:\.\d+)?)\s*[)）]$/.exec(t), n = NUMBER.exec(t);
    if (m || n) { stops.push({ at: Number((m?.[2] ?? n[1]).replace("−", "-")), label: m?.[1] ?? "", x: it.x }); used.add(i); }
  });
  stops.sort((a, b) => a.at - b.at);
  const [a, z] = [stops[0], stops.at(-1)];
  if (new Set(stops.map((s) => s.at)).size < 3 || !(z.x > a.x) || stops.some((s) => Math.abs((s.x - a.x) / (z.x - a.x) - (s.at - a.at) / (z.at - a.at)) > 0.12)) return items;
  items.forEach((it, i) => { const s = seg(it, i); if (((it?.type === "point" || (it?.type === "circle" && !it.text)) && pair([it.x, it.y]) && near([it.x, it.y], line, 14)) || (s && s !== line && i !== line.i && s.dy <= 40 && s.dx <= 4 && near(s.a, line, 24))) used.add(i); });
  const made = dataItem({ type: "track", dir: "right", stops: [...new Map(stops.map((s) => [s.at, { at: s.at, label: s.label }])).values()] }, 0, { again: true }).item;
  return made ? replaced(items, used, line.i, made) : items;
}

// Arrows from one spot whose ends the planner left out; the way a force points is in its name.
const endless = (items) => { const spots = items.filter((it) => it?.type === "arrow" && it.on !== "axes" && !it.text && pair(it.from) && pair(it.to) && it.to[0] - it.from[0] === 70 && it.from[1] - it.to[1] === 70); if (spots.length > 2) return spots; /* the tail tidy-items.js gives an arrow of one spot: four forces all pointed up and to the right (macOS, Windows, 2026-12-27) */ const a = items.filter((it) => it?.type === "arrow" && it.on !== "axes" && !it.text && pair(it.from) && !pair(it.to) && !fin(it.x)); return a.filter((it) => a.some((o) => o !== it && Math.hypot(o.from[0] - it.from[0], o.from[1] - it.from[1]) <= 6)); };
const WAYS = [[/^(?:F?_?\{?N|支|浮)/, [0, -1]], [/^(?:f|F_?\{?f|摩|滑|阻)/, [-1, 0]], [/^(?:G|mg|重)/, [0, 1]], [/^(?:F|T|拉|推|牵|牽)/, [1, 0]]];
const way = (it) => WAYS.find(([re]) => re.test(String(it.label ?? "").trim()))?.[1];

// Three forces or more from one spot with no name at their tips: the figure says nothing, and the run said done (macOS, 2026-12-27).
function nameless(items, said) {
  if (!/受力|力的|\bforces?\b/i.test(said)) return false;
  const all = items.filter((it) => it?.type === "arrow" && it.on !== "axes" && pair(it.from) && pair(it.to)), hub = all.find((a) => all.filter((b) => Math.hypot(a.from[0] - b.from[0], a.from[1] - b.from[1]) <= 6).length >= 3)?.from;
  const names = items.filter((it) => (it?.type ?? "text") === "text" && it.text && fin(it.x) && fin(it.y) && !/\n|\\n/.test(it.text));
  return !!hub && all.filter((a) => Math.hypot(a.from[0] - hub[0], a.from[1] - hub[1]) <= 6 && !a.text && !a.label && !names.some((n) => Math.hypot(n.x - a.to[0], n.y - a.to[1]) <= 120)).length >= 3;
}

// Weight up and support down on one box are each other's names: a weight never points up (macOS, 2026-12-27).
function upright(items) {
  const wrong = items.filter((it) => it?.type === "arrow" && pair(it.from) && pair(it.to) && way(it)?.[1] && Math.abs(it.to[0] - it.from[0]) <= 6 && (it.to[1] - it.from[1]) * way(it)[1] < 0);
  if (wrong.length !== 2 || way(wrong[0])[1] === way(wrong[1])[1]) return items;
  return items.map((it) => (wrong.includes(it) ? { ...it, label: wrong[it === wrong[0] ? 1 : 0].label } : it));
}

/** Plain lines from one spot in a figure of forces are its arrows: they had no heads (macOS, 2026-12-27). again: it went back once, so ends left out are drawn by name. */
export function forceArrows(items, said = "", { again = false } = {}) {
  if (Array.isArray(items)) items = upright(items);
  const open = (again && Array.isArray(items) ? endless(items) : []).filter((it) => !pair(it.to));
  if (open.length && open.every(way)) return items.map((it) => (open.includes(it) ? { ...it, to: it.from.map((v, i) => v + way(it)[i] * 60) } : it));
  if (!Array.isArray(items) || !/受力|力的|\bforces?\b/i.test(said) || items.some((it) => it?.type === "arrow")) return items;
  const lines = items.map(seg).filter(Boolean), same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 6, from = lines.flatMap((s) => [s.a, s.b]).find((p) => lines.filter((s) => same(s.a, p) || same(s.b, p)).length >= 3);
  return from ? items.map((it, i) => { const s = lines.find((l) => l.i === i); return s && same(s.a, from) !== same(s.b, from) ? { ...it, type: "arrow", from: same(s.a, from) ? s.a : s.b, to: same(s.a, from) ? s.b : s.a } : it; }) : items;
}

/**
 * Why strokes that are a graph or a row of places drawn by hand go back for its data, or "". back: it went back once
 * already; then only axes or a row without values do, since they say nothing (macOS, 2026-12-26).
 */
export function drawnByHand(items, { back = false, said = "", drawn = false } = {}) {
  // Axes as the lines of a graph, in places of the picture, and the real line beside them: "(10, 2)" stood at 530 (macOS, 2026-12-27).
  if (!back && Array.isArray(items) && items.some((it) => isData(it) && cross(it)) && items.some((it) => it?.type === "polyline" && it.on !== "axes")) return GRAPH;
  if (!back && Array.isArray(items) && endless(items).length) return 'an arrow needs both its ends, {type: "arrow", from: [x, y], to: [x, y], label}. Call mark_screen again with every item.';
  if (!back && Array.isArray(items) && nameless(items, said)) return 'every force needs its name and size on its own arrow: {type: "arrow", from, to, label: "G = 20 N"}. Call mark_screen again with every item.';
  if (!Array.isArray(items) || items.some(isData) || items.some((it) => ["polygon", "arc", "angle"].includes(it?.type))) return "";
  const list = flatItems(items), segs = list.map(seg).filter(Boolean), again = "Call mark_screen again with every item.";
  // Axes with nothing on them, their line drawn beside them in places of the picture: its values are nowhere.
  const bare = list.some((it) => it?.type === "axes") && !list.some((it) => it?.on === "axes" && it.type !== "axes" && it.type !== "text"), loose = bare && list.some((it) => it?.type === "polyline" && it.points?.length > 2);
  if (list.some((it) => it?.type === "axes") && !loose) return "";
  // One bent line and no word on it, where a graph was asked for: the second call sent it again and the run said done (macOS, 2026-12-27).
  const strokes = list.filter((it) => ["line", "arrow", "polyline", "point", "rect"].includes(it?.type));
  if (back && ASKS.test(said) && strokes.length === 1 && strokes[0].type === "polyline" && strokes[0].points?.length > 2 && !strokes[0].closed && !strokes[0].label) return `your ${strokes[0].points.length}-point line is only places in the picture, without axes or values: ${GRAPH}`;
  // Sent back for its figure, the working came alone, or with one arrow, and the run said done (macOS, 2026-12-27).
  if (back && !drawn && figureMissing(list, said)) return `the figure the user asked for is not among your items. ${FIGURES}`;
  // Without one number on its axes it says nothing, the second time as well (macOS, 2026-12-27).
  const hand = axesOf(list);
  if (loose || (hand && (!back || !hand.numbers))) return GRAPH;
  const rows = segs.filter((s) => Math.hypot(s.dx, s.dy) >= LONG && (s.dx <= 4 || s.dy <= 4)).some((s) => {
    const dots = list.filter((it) => (it?.type === "point" || (it?.type === "circle" && !it.text)) && pair([it.x, it.y]) && near([it.x, it.y], s, 14)).length;
    const ticks = segs.filter((t) => t !== s && Math.hypot(t.dx, t.dy) < LONG && (s.dx <= 4 ? t.dy <= 4 : t.dx <= 4) && [t.a, t.b].some((p) => near(p, s, 20))).length;
    const said = list.filter((it) => (it?.type ?? "text") === "text" && /\d/.test(String(it.text ?? "")) && !/\n|\\n/.test(it.text) && pair([it.x, it.y]) && near([it.x, it.y], s, 140)).length;
    // Arrows along the line itself are the stretches of its places: two trains' names stood on each other (macOS, 2026-12-27).
    const along = segs.filter((t) => t !== s && t.it.type === "arrow" && [t.a, t.b].every((p) => near(p, s, 12)) && Math.hypot(t.dx, t.dy) < Math.hypot(s.dx, s.dy) - 8).length;
    return dots + ticks + along >= 3 && !(back && said >= 2);
  });
  // Arrows end to end with times beside them are places too; the second time only when the times are out of order along the way.
  const way = wayOf(list), times = way ? timesOf(list, way).map((q) => q.t) : [], order = times.every((t, i) => !i || t > times[i - 1]);
  // Dots under each other named by their times, equally far apart: a throw rose 15 m a second to its top (macOS, 2026-12-27).
  return rows || column(list) || (times.length > 1 && (!back || !order)) ? `places along a path are one item of their values, {type: "track", dir: "down", "up" or "right", unit, stops: [{at: value, label}, ...], spans: [{from, to, label}]}, with no lines, points or coordinates of your own. ${again}` : "";
}

const FIGURES = 'A graph is one item {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...]}; places on a way (a fall, a throw, a number line) are one item {type: "track", dir: "down", "up" or "right", unit, stops: [{at: value, label}, ...], spans: [{from, to, label}]}; forces are one arrow each, with its label. Call mark_screen again with every item, the working too.';
const ASKS = /(?:画|畫|作|绘|繪|配)[^。！？!?]{0,16}(?:示意图|示意圖|图像|圖像|曲线图|曲線圖|受力图|受力圖|数轴|數軸|线段图|線段圖|折线图|折線圖|函数图|函數圖|草图|草圖|[-–—]\s*[a-z]\s*[图圖])|\b(?:draw|sketch|plot)\b[^.!?]{0,40}\b(?:diagram|graph|chart|figure|number line)\b/i;
const COURSE = /(?:下落|上升|运动|運動|上抛|上拋)[^。！？!?]{0,6}(?:示意图|示意圖|草图|草圖)|(?:上抛|上拋|落体|落體)[^！？!?]{0,30}(?:示意图|示意圖)/, PLACED = /\d\s*(?:km|cm|mm|m|s|米|秒)(?![\w/²³^])/i;
const FIGURE = ["polygon", "arc", "angle", "axes", "graph", "track", "star"];

/** Why working without the figure that was asked for goes back, or "": one bare arrow through the text was all of a "diagram" (macOS, 2026-12-27). */
export function figureMissing(items, said = "") {
  if (!Array.isArray(items) || !ASKS.test(said)) return "";
  if (axesAlone(items)) return 'your two tracks are only the axes of a graph, and its line is missing: give one item {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...]} in the values of the two quantities, without the tracks. Call mark_screen again with every item, the working too.';
  if (items.some((it) => FIGURE.includes(it?.type))) return "";
  // One place given twice is one: an arrow, its start and the start again with its name passed for a throw (macOS, 2026-12-27).
  const twice = (it, i) => it.type === "point" && items.some((o, j) => o?.type === "point" && Math.hypot(o.x - it.x, o.y - it.y) < 6 && (it.label ? !!o.label && j < i : !!o.label || j < i));
  const strokes = items.filter((it, i) => ["line", "arrow", "polyline", "point", "circle", "rect"].includes(it?.type) && !it.text && !twice(it, i));
  // Arrows with nothing said by them are no figure either: a throw was two arrows and a dot (macOS, 2026-12-27).
  const said1 = items.filter((it) => (it?.type ?? "text") === "text" && String(it?.text ?? "").trim() && it.q == null && !it.choice && !/\n|\\n/.test(it.text) && [...it.text].length <= 24).length + strokes.filter((it) => it.label).length;
  // "v₀ = 30 m/s" and "g = 10 m/s²" on two arrows show no way: a throw needs its heights or its times (macOS, 2026-12-27).
  const names = items.flatMap((it) => ((it?.type ?? "text") === "text" ? (/\n|\\n/.test(String(it?.text ?? "")) || it?.q != null ? [] : [it?.text]) : [it?.label, it?.text])).filter(Boolean), placeless = COURSE.test(said) && !names.some((n) => PLACED.test(mathText(String(n))));
  if ((strokes.length > 2 && said1 > 1 && !placeless) || strokes.length > 8 || !items.some((it) => (it?.type ?? "text") === "text" && String(it?.text ?? "").split(/\n|\\n/).filter((l) => l.trim()).length >= 3)) return "";
  return `the user asked for a figure too, and your items hold none that says anything. ${FIGURES}`;
}

const WORKING = /思路|过程|過程|步骤|步驟|讲一下|講一下|讲讲|\b(?:explain|working|steps|solve)\b/i;
/** Why a figure without the working that was asked for goes back, or "" (macOS, 2026-12-27). */
export function workingMissing(items, said = "", drawn = false) {
  if (!Array.isArray(items) || !WORKING.test(said)) return "";
  // Only a ring round the choice came, and the run said that the working was written (macOS, 2026-12-27).
  if (!drawn && items.length && items.every((it) => it?.choice || /^\s*[(（]?[A-H][.．、)）]?\s*$/.test(String(it?.text ?? "")))) return `the user asked for the working${ASKS.test(said) ? " and a figure" : ""} too, and your items hold only the answer: add {type: "text", text: the working, one step a line}${ASKS.test(said) ? ' and the figure as one item, {type: "track", dir, unit, stops: [{at: value, label}, ...]} or {type: "graph", xname, xunit, yname, yunit, points}' : ""}. Call mark_screen again with every item.`;
  // Four arrows with their names, drawn by hand, are a figure as well: they came alone and the run said done (macOS, 2026-12-27).
  if (!items.some(isData) && !(ASKS.test(said) && items.filter((it) => ["arrow", "line", "polyline"].includes(it?.type) && !it.text).length > 2)) return "";
  return items.some((it) => (it?.type ?? "text") === "text" && [...String(it?.text ?? "")].length > 24) ? "" : 'the user asked for the working too, and your items hold only the figure: add {type: "text", text: the working, one step a line}. Call mark_screen again with every item, the figure too.';
}

const AGAIN = 'the page asks for a value and your working never works it out. Put the numbers of the question in, one step a line, down to the value with its unit, and call mark_screen again with every item, the figure too.';
// "5. Working out gives the total distance." and "6. Put the values in. So B." stood for the values themselves (macOS, 2026-12-27).
function unsaid(page, text) {
  const rows = text.split("\n"), one = page.replace(/\n/g, ""), sums = text.replace(/(?:1\/2|½|0\.5)\s*[·×*]?\s*(?=[a-z(])/gi, "");
  if (/[(（]\s*[)）]/.test(one) && /A\s*[.．、]\s*[-−]?\d/.test(one)) return !/\d[\sa-z/²³]*[-−–+×÷*/·^²]|[=≈]\s*[-−]?\d|(?:为|為|是|约|約|得)\s*[-−]?\d/i.test(sums);
  const x = /(?<![要请請需追寻尋恳懇征徵])求(?!证|證|导|導)[^。；;，,？?]{0,30}?([\u4e00-\u9fff]{2})(?=[。；;？?]|$)/.exec(one)?.[1], at = x ? rows.map((l, i) => (l.includes(x) ? i : -1)).filter((i) => i >= 0) : [];
  return at.length > 0 && !rows.slice(at[0]).some((l) => /\d/.test(l.replace(/^\s*[(（]?\d+\s*[.．、)）]/, "")));
}

const SEEKS = /(?<![要请請需追寻尋恳懇征徵])求(?!证|證|导|導)|多少|几(?:小时|分钟|秒|天|个|米|千米)|幾(?:小時|分鐘|秒|天|個|米|千米)|\b(?:how (?:much|many|far|long|fast)|calculate|work out)\b/i;
/** Why working without one worked-out value goes back, or "": "the distance is made up of two parts" was all the answer to "find the distance" (macOS, 2026-12-27). words: the page's lines. */
export function resultMissing(items, words, said = "") {
  if (!Array.isArray(items) || !WORKING.test(said) || /不要.{0,6}(?:答案|计算|計算)|\b(?:hint|no answer|without the answer)\b/i.test(said)) return "";
  const page = (words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join("\n"), text = items.filter((it) => (it?.type ?? "text") === "text" && it?.text != null).map((it) => mathText(it.text)).join("\n");
  if (/\d/.test(page) && text.split("\n").filter((l) => l.trim()).length > 2 && unsaid(page, text)) return AGAIN;
  // "t₁ = 10 min, s₁ = 2 km" says the question's numbers over again and works nothing out (macOS, 2026-12-27).
  const given = new Set((page.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)), got = [...text.matchAll(/(?:[=≈]|为|為|是|约|約|得|\bis|[：:])\s*[-−]?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])), again = got.length > 0 && got.every((v) => !v || given.has(v)) && !/[\d)）][\sa-z/²³]*[-−–+×÷*/·^]\s*[(（]?\s*\d|[√½¼¾⅓⅔]/i.test(text.replace(/[|∣]/g, "")); // "|2| * |−4| / 2 = 4"
  if (!SEEKS.test(page) || !/\d/.test(page) || text.split("\n").filter((l) => l.trim()).length < 3 || !again && /[=≈]\s*[-−(（|]*\s*[\d√π½¼¾⅓⅔]|(?:为|為|是|约|約|得|\bis)\s*[-−]?\d|[：:]\s*[-−]?\d+(?:\.\d+)?\s*\S{0,6}\s*$/m.test(text)) return "";
  return AGAIN;
}

/** Why a graph whose values are places of the picture goes back, or "": a speed of 20 m/s was given as 750 and 500 (macOS, 2026-12-27). */
export function pictureValues(items, words) {
  if (!Array.isArray(items)) return "";
  const said = [...(words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")), ...items.filter((it) => (it?.type ?? "text") === "text" && it?.text != null).map((it) => mathText(it.text))].join("\n"), numbers = new Set((said.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  const placed = items.some((it) => it?.type === "graph" && [0, 1].every((k) => { const v = [...new Set(it.lines.flatMap((l) => l.points.map((p) => Math.abs(p[k]))).filter((n) => n))]; return v.length && Math.min(...v) >= 100 && v.filter((n) => numbers.has(n)).length < v.length / 2; }));
  return placed ? 'the graph\'s points are places in the picture: give the values of the two quantities worked out from the question ("20" for 20 m/s), and call mark_screen again with every item.' : "";
}
