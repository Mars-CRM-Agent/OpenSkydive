// Figures given as data (docs/screen-board.md). A planner that drew a graph stroke by stroke got it wrong in a new way in
// every take: the line left its axes, ran through them, had no numbers or went over the browser's toolbar (macOS,
// 2026-12-26). Here it gives the values only: graph (points, names, units) and track (places along a path, by value).
// Scale, axes, numbers and the place on the screen are the program's (chart.js, track.js, lay-out.js).
import { flatItems } from "./board-axes.js";

const num = (v) => (typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "string" && /^\s*[-−+]?\d+(\.\d+)?\s*[^\d\s]*\s*$/.test(v) ? Number.parseFloat(v.replace("−", "-")) : null);
const words = (...vs) => { for (const v of vs) { if (typeof v === "string" && v.trim()) return v.trim(); if (typeof v === "number") return String(v); } return ""; };
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const first = (o, keys) => keys.map((k) => o?.[k]).find((v) => v != null);
const KIND = { graph: "graph", chart: "graph", plot: "graph", track: "track", path: null, numberline: "track", number_line: "track", timeline: "track", scale: "track" };

/** Is an item figure data, already in the one form below? */
export const isData = (it) => it?.type === "graph" || it?.type === "track";

// "t (s)" from a name and a unit; a name that has its unit keeps it.
function axisName(o, k) {
  const side = o[k] && typeof o[k] === "object" && !Array.isArray(o[k]) ? o[k] : o[`${k}Axis`] && typeof o[`${k}Axis`] === "object" ? o[`${k}Axis`] : {};
  const name = words(side.name, side.label, side.title, o[`${k}name`], o[`${k}label`], o[`${k}_name`], o[`${k}_label`], o[`${k}Name`], o[`${k}Label`], o[k]), unit = words(side.unit, o[`${k}unit`], o[`${k}_unit`], o[`${k}Unit`]);
  return { name: name || k, unit: !!unit || /[(（/]/.test(name), text: unit && !name.includes(unit) ? `${name || k} (${unit})` : name || k };
}

// One data point: [x, y], {x, y}, or an object of two numbers ({t: 0, v: 20}); its label when it has one.
function dataPoint(p) {
  if (Array.isArray(p)) { const x = num(p[0]), y = num(p[1]); return x == null || y == null ? null : { x, y, label: words(typeof p[2] === "string" ? p[2] : "") }; }
  if (!p || typeof p !== "object") return null;
  const own = Object.entries(p).filter(([k, v]) => !/label|text|name|open|color/i.test(k) && num(v) != null).map(([, v]) => num(v));
  const x = num(p.x) ?? own[0], y = num(p.y) ?? own[1];
  return x == null || y == null ? null : { x, y, label: words(p.label, p.text, p.name), open: p.open === true };
}

function graph(o, i) {
  const src = list(first(o, ["lines", "series", "curves", "data"])), nested = src.length && src.every((l) => l && typeof l === "object" && !Array.isArray(l) && Array.isArray(first(l, ["points", "data"])));
  const lines = (nested ? src : [{ points: first(o, ["points", "data", "lines", "series"]), label: words(o.label, o.formula) }]).map((l) => {
    const points = list(first(l, ["points", "data"])).map(dataPoint).filter(Boolean);
    return { points: points.map((p) => [p.x, p.y]).slice(0, 600), label: words(l.label, l.name, l.formula), color: l.color, dashed: l.dashed === true, named: points.filter((p) => p.label) };
  }).filter((l) => l.points.length > 1 && new Set(l.points.map(String)).size > 1);
  if (!lines.length) return { problem: `item ${i + 1} (graph) needs points: 2 or more [x, y] in the values of the two quantities` };
  const marks = [...list(first(o, ["marks", "labels"])).map(dataPoint).filter(Boolean), ...lines.flatMap((l) => l.named)].slice(0, 12);
  for (const l of lines) delete l.named;
  return { item: { type: "graph", xAxis: axisName(o, "x"), yAxis: axisName(o, "y"), lines: lines.slice(0, 6), marks, ...(words(o.title) && { title: words(o.title) }), ...(o.color && { color: o.color }) } };
}

const DIR = { down: "down", vertical: "down", 向下: "down", up: "up", 向上: "up", left: "left", 向左: "left" };
function track(o, i) {
  const at = (s) => (s && typeof s === "object" ? num(first(s, ["at", "value", "position", "pos", "x", "y", "s", "h"])) : num(s));
  const stops = list(first(o, ["stops", "points", "marks", "positions", "ticks"])).map((s) => (Array.isArray(s) ? { at: num(s[0]), label: words(s[1]) } : { at: at(s), label: s && typeof s === "object" ? words(s.label, s.text, s.name) : "" })).filter((s) => s.at != null);
  const spans = list(first(o, ["spans", "segments", "ranges", "intervals"])).map((s) => (Array.isArray(s) ? { from: num(s[0]), to: num(s[1]), label: words(s[2]) } : { from: num(first(s, ["from", "start"])), to: num(first(s, ["to", "end"])), label: words(s?.label, s?.text, s?.name) })).filter((s) => s.from != null && s.to != null && s.from !== s.to).slice(0, 6);
  for (const s of spans) for (const v of [s.from, s.to]) if (!stops.some((q) => q.at === v)) stops.push({ at: v, label: "" });
  if (new Set(stops.map((s) => s.at)).size < 2) return { problem: `item ${i + 1} (track) needs stops: 2 or more {at: a number, label}` };
  return { item: { type: "track", dir: DIR[String(o.dir ?? o.direction ?? "").toLowerCase()] ?? "right", name: words(o.name, o.title), unit: words(o.unit), stops: stops.sort((a, b) => a.at - b.at).slice(0, 16), spans, ...(o.color && { color: o.color }) } };
}

/** An item given as data in its one form: {item}, {problem}, or null when it is another kind of item. */
export function dataItem(raw, i = 0) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const named = KIND[String(raw.type ?? raw.shape ?? raw.kind ?? "").toLowerCase()], key = named ?? ["graph", "track"].find((k) => raw[k] && typeof raw[k] === "object" && raw.type == null);
  if (!key) return null;
  const inner = raw[key] && typeof raw[key] === "object" && !Array.isArray(raw[key]) ? raw[key] : {};
  return (key === "graph" ? graph : track)({ ...raw, ...inner }, i);
}

const pair = (p) => Array.isArray(p) && num(p[0]) != null && num(p[1]) != null;
const LOPSIDED = 2.5; // times one range may be the other for one unit both ways

/**
 * Axes with their line as graph data, when one unit both ways cannot show them (0 to 5 s against 0 to 25 m/s stood 750
 * pixels tall, over the toolbar) or they carry quantities. A graph of a plane figure (circles, polygons) stays as it is.
 */
export function graphFromAxes(items) {
  if (!Array.isArray(items)) return items;
  const a = items.findIndex((it) => it?.type === "axes"), ax = items[a], own = items.map((it, i) => i).filter((i) => i > a && items[i]?.on === "axes");
  if (a < 0 || items.filter((it) => it?.type === "axes").length > 1 || own.some((i) => !["line", "arrow", "polyline", "point", "text", undefined].includes(items[i].type))) return items;
  const strokes = own.map((i) => items[i]).filter((it) => ["line", "arrow", "polyline"].includes(it.type) && !it.dashed).map((it) => ({ points: (it.type === "polyline" ? list(it.points) : [it.from, it.to]).filter(pair), label: it.label, color: it.color }));
  const all = strokes.flatMap((s) => s.points), wide = (k) => Math.max(...all.map((p) => Math.abs(p[k])), 1e-9), ratio = all.length ? wide(1) / wide(0) : 1;
  if (!all.length || !(ratio > LOPSIDED || ratio < 1 / LOPSIDED || /[(（/]/.test(`${ax.xlabel ?? ""}${ax.ylabel ?? ""}`))) return items;
  // Strokes that go on where the last one ended are one line.
  const lines = [];
  for (const s of strokes) { const last = lines.at(-1); if (last && String(last.points.at(-1)) === String(s.points[0])) { last.points.push(...s.points.slice(1)); last.label ??= s.label; } else lines.push({ ...s, points: [...s.points] }); }
  const texts = own.map((i) => items[i]).filter((it) => (it.type ?? "text") === "text"), formula = texts.find((t) => /=/.test(String(t.text ?? "")));
  if (formula && lines.length === 1) lines[0].label ??= formula.text;
  const made = dataItem({ type: "graph", xname: ax.xlabel, yname: ax.ylabel, lines, marks: own.map((i) => items[i]).filter((it) => it.type === "point"), color: ax.color }).item;
  if (!made) return items;
  const kept = items.map((it, i) => i).filter((i) => !own.includes(i));
  return kept.map((i) => (i === a ? made : items[i]?.beside == null ? items[i] : { ...items[i], beside: own.includes(items[i].beside) ? kept.indexOf(a) : kept.indexOf(items[i].beside) }));
}

const seg = (it) => (["line", "arrow"].includes(it?.type) && it.on !== "axes" && !it.text && pair(it.from) && pair(it.to) ? { it, a: it.from, b: it.to, dx: Math.abs(it.to[0] - it.from[0]), dy: Math.abs(it.to[1] - it.from[1]) } : null);
const near = (p, s, m) => { const [ax, ay] = s.a, [bx, by] = s.b, l = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / l)); return Math.hypot(p[0] - ax - t * (bx - ax), p[1] - ay - t * (by - ay)) <= m; };
const LONG = 90;

/** Why strokes that are a graph or a row of places drawn by hand go back for its data, or "". */
export function drawnByHand(items) {
  if (!Array.isArray(items) || items.some(isData) || items.some((it) => ["axes", "polygon", "arc", "angle"].includes(it?.type))) return "";
  const list = flatItems(items), segs = list.map(seg).filter(Boolean), again = "Call mark_screen again with every item.";
  const level = segs.filter((s) => s.dx >= LONG && s.dy <= 4), upright = segs.filter((s) => s.dy >= LONG && s.dx <= 4);
  const line = (box) => list.some((it) => {
    const p = it?.type === "polyline" && it.on !== "axes" ? it.points?.filter(pair) ?? [] : it?.type === "line" && !it.dashed ? seg(it) && [it.from, it.to] : null;
    return p?.length > 1 && p.some((q, i) => i && Math.abs(q[0] - p[i - 1][0]) > 8 && Math.abs(q[1] - p[i - 1][1]) > 8) && p.every((q) => q[0] >= box[0] - 20 && q[0] <= box[1] + 20 && q[1] >= box[2] - 20 && q[1] <= box[3] + 20);
  });
  const axes = level.some((h) => upright.some((v) => (h.it.type === "arrow" || v.it.type === "arrow") && [v.a, v.b].some((p) => near(p, h, 24)) && line([Math.min(h.a[0], h.b[0]), Math.max(h.a[0], h.b[0]), Math.min(v.a[1], v.b[1]), Math.max(v.a[1], v.b[1])])));
  if (axes) return `a graph is one item of its data, {type: "graph", xname, xunit, yname, yunit, points: [[x, y], ...] in the values of the quantities}, with no arrows, lines, numbers or coordinates of your own. ${again}`;
  const rows = segs.filter((s) => Math.hypot(s.dx, s.dy) >= LONG && (s.dx <= 4 || s.dy <= 4)).some((s) => {
    const dots = list.filter((it) => (it?.type === "point" || (it?.type === "circle" && !it.text)) && pair([it.x, it.y]) && near([it.x, it.y], s, 14)).length;
    const ticks = segs.filter((t) => t !== s && Math.hypot(t.dx, t.dy) < LONG && (s.dx <= 4 ? t.dy <= 4 : t.dx <= 4) && [t.a, t.b].some((p) => near(p, s, 20))).length;
    return dots + ticks >= 3;
  });
  return rows ? `places along a path are one item of their values, {type: "track", dir: "down" or "right", unit, stops: [{at: value, label}, ...], spans: [{from, to, label}]}, with no lines, points or coordinates of your own. ${again}` : "";
}
