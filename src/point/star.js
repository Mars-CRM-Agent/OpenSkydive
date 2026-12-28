// Arrows that leave one spot, each with its name, are the forces on a body: one figure of the program's own. Drawn where
// the planner put them, a name was left behind on the question, or the arrows stood in the working (macOS, 2026-12-27).
// Only their ways, names and lengths are kept; names that all say a number give the lengths ("F = 10 N", "f = 4 N").
import { textWidth } from "./board.js";
import { mathText } from "./mathtext.js";
import { colour, INK, kit, LINE, shown } from "./plot-kit.js";

const fin = Number.isFinite, pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const HUB = 90, REACH = 130, FAR = 420; // how far apart the tails, a name from its tip, and a tip from the body may be
const line1 = (v) => { const t = mathText(String(v ?? "")).trim(); return t && !/\n|\\n/.test(t) && [...t].length <= 24 ? t : ""; };
const force = (v) => Number(/=\s*(\d+(?:\.\d+)?)\s*k?N\s*$/i.exec(shown(v))?.[1] ?? NaN);

/**
 * Items with such arrows as one {type: "star", arrows: [{v: [across, down], label}], color}. nx, ny: screen units per item
 * unit; clear(x0, y0, x1, y1): is that part of the page free of print? Arrows on a picture of the page stay on it.
 */
export function starOf(items, { nx = 1, ny = 1, clear = () => true } = {}) {
  if (!Array.isArray(items) || items.some((it) => ["graph", "track", "axes", "polygon", "arc", "angle"].includes(it?.type)) || !items.some((it) => (it?.type ?? "text") === "text" && String(it?.text ?? "").split(/\n|\\n/).filter((l) => l.trim()).length >= 3)) return items;
  const arrowsOf = items.map((it, i) => ({ it, i })).filter(({ it }) => (it?.type === "arrow" || (it?.type === "line" && !it.dashed)) && it.on !== "axes" && it.q == null && pair(it.from) && pair(it.to));
  // A dashed arrow is a force of its own ("N = 20N" up from the box) unless a full one goes the same way (macOS, 2026-12-27).
  const same = (a, b) => { const v = (q) => [q.it.to[0] - q.it.from[0], q.it.to[1] - q.it.from[1]], [p, q] = [v(a), v(b)]; return dist(a.it.from, b.it.from) <= HUB && p[0] * q[0] + p[1] * q[1] > 0.95 * Math.hypot(...p) * Math.hypot(...q); }, all = arrowsOf.filter((a) => !a.it.dashed || !arrowsOf.some((b) => b !== a && !b.it.dashed && same(a, b)));
  // Round the middle of the tails, not round one of them: a box 100 wide left its friction 100 from its pull, out of the figure and off the screen (macOS, 2026-12-27).
  const round = (p) => all.filter((a) => dist(a.it.from, p) <= HUB), mid = (l) => [0, 1].map((k) => l.reduce((v, a) => v + a.it.from[k], 0) / l.length);
  const first = all.map((a) => round(a.it.from)).reduce((m, l) => (l.length > m.length ? l : m), []), wide = first.length >= 3 ? round(mid(first)) : [];
  const body = wide.length >= first.length ? wide : first, hub = body.length ? mid(body) : [0, 0];
  // A plain line inside the body or past it is part of its picture: a line drawn down a box, and the ground, counted as forces (Windows, 2026-12-27).
  const along = ({ from: [x, y], to: [u, v] }) => ((hub[0] - x) * (u - x) + (hub[1] - y) * (v - y)) / ((u - x) ** 2 + (v - y) ** 2 || 1), plain = (it) => it.type === "line" && !line1(it.text) && !line1(it.label);
  const inside = ({ it }) => plain(it) && Math.max(dist(it.from, hub), dist(it.to, hub)) <= HUB / 2, near = body.filter((a) => !inside(a) && !(plain(a.it) && along(a.it) > 0.2 && along(a.it) < 0.8));
  const out = near.filter((a) => dist(a.it.to, hub) > dist(a.it.from, hub) + 8 && dist(a.it.to, hub) < FAR), used = new Set(out.map((a) => a.i));
  if (out.length < 3 || out.length > 6 || out.length < near.length) return items;
  const arrows = out.map(({ it }) => ({ it, v: [(it.to[0] - it.from[0]) * nx, (it.to[1] - it.from[1]) * ny], label: [line1(it.text), line1(it.label)].sort((a, b) => b.length - a.length)[0] })), way = (a) => Math.atan2(a.v[1], a.v[0]);
  if (arrows.some((a, i) => arrows.some((b, j) => j > i && Math.cos(way(a) - way(b)) > 0.95))) return items; // two one way are no forces of one body
  // Weight is down: heights counted upwards turned the whole figure over (Windows, 2026-12-27).
  if (arrows.some((a) => /重力|^G(?![A-Za-z])|^mg/.test(a.label) && -a.v[1] > 4 * Math.abs(a.v[0]))) for (const a of arrows) a.v[1] *= -1;
  const xs = [hub[0], ...arrows.map((a) => a.it.to[0])], ys = [hub[1], ...arrows.map((a) => a.it.to[1])];
  // Round the body only: a tip on the answer area's own frame left the drawing to the planner's hand (macOS, 2026-12-27).
  const part = (v, k) => hub[k] + (v - hub[k]) * 0.75;
  if (!clear(part(Math.min(...xs), 0), part(Math.min(...ys), 1), part(Math.max(...xs), 0), part(Math.max(...ys), 1))) return items;
  // Names written as texts of their own: each to the nearest tip that has none, the closest pair first.
  const words = items.map((it, i) => ({ it, i, t: line1(it?.text) })).filter(({ it, i, t }) => t && !used.has(i) && (it.type ?? "text") === "text" && it.q == null && fin(it.x) && fin(it.y) && [...t].length <= 16).map((w) => ({ ...w, at: [w.it.x + textWidth(w.t, 8), w.it.y + 10] }));
  const ends = arrows.filter((a) => !a.label).flatMap((a) => words.map((w) => ({ a, w, d: dist(w.at, a.it.to) }))).filter((q) => q.d <= REACH).sort((p, q) => p.d - q.d);
  for (const { a, w } of ends) if (!a.label && !used.has(w.i)) { a.label = w.t; used.add(w.i); }
  if (arrows.some((a) => !a.label)) return items;
  // The body itself, drawn as a box or a dot, and the ground under it.
  items.forEach((it, i) => {
    if (used.has(i) || !it || typeof it !== "object") return;
    if (it.type === "line" && pair(it.from) && pair(it.to) && inside({ it })) used.add(i);
    const c = it.type === "rect" ? [it.x + (it.w ?? 0) / 2, it.y + (it.h ?? 0) / 2] : ["point", "circle"].includes(it.type) || (it.type === "polyline" && !it.points) ? [it.x, it.y] : null;
    if (c && (pair(c) ? dist(c, hub) <= HUB && !((it.w ?? 0) > FAR) : true)) used.add(i);
    if ((it.type ?? "text") === "text" && pair([it.x, it.y]) && dist([it.x, it.y], hub) <= HUB * 2 && line1(it.text) && [...line1(it.text)].length <= 6 && !/[\d=]/.test(it.text)) used.add(i); // the body's name
    if (it.type === "line" && pair(it.from) && pair(it.to) && !it.text && !it.label && Math.abs(it.from[1] - it.to[1]) <= 4 && Math.abs(it.from[1] - hub[1]) <= HUB * 1.5 && Math.min(it.from[0], it.to[0]) < hub[0] && Math.max(it.from[0], it.to[0]) > hub[0]) used.add(i);
  });
  const at = Math.min(...out.map((a) => a.i)), star = { type: "star", arrows: arrows.map(({ v, label }) => ({ v, label })), color: arrows[0].it.color };
  return items.flatMap((it, i) => (i === at ? [star] : used.has(i) ? [] : [it]));
}

const BODY = 13;
// The number of the arrow that pulls the other way and was given as long: "N" holds "G = 20 N".
const against = (arrows, i, n) => { const [x, y] = arrows[i].v, l = Math.hypot(x, y), j = arrows.findIndex((a, k) => { const m = Math.hypot(...a.v); return n[k] > 0 && (a.v[0] * x + a.v[1] * y) / (l * m) < -0.95 && Math.abs(m - l) <= l * 0.1; }); return j < 0 ? null : n[j]; };
// Each arrow as {u: its way, r: its length (1 the longest), label, w}: by the numbers the names say. "F = 10 N" and
// "f = 4 N" beside a plain "N" and "G" stood equally long (macOS, 2026-12-27); those two keep a middle length.
function setOut(s, size) {
  const n = s.arrows.map((a) => force(a.label)), said = n.filter((v) => v > 0).length >= 2, top = Math.max(...n.filter((v) => v > 0)), len = said ? n.map((v, i) => (v > 0 ? v : against(s.arrows, i, n) ?? top * 0.7)) : s.arrows.map((a) => Math.hypot(...a.v)), most = Math.max(...len);
  return s.arrows.map((a, i) => { const l = Math.hypot(...a.v), t = shown(a.label); return { u: [a.v[0] / l, a.v[1] / l], r: Math.max(said ? 0.3 : 0.5, len[i] / most), label: t, w: textWidth(t, size) }; });
}
const level = (a) => Math.abs(a.u[0]) >= 0.5;
// Room to each side of the body for shafts of length R and their names: a level arrow's beyond its tip, an upright one's beside it.
function sides(arrows, size, k, R) {
  const e = { l: BODY * k, r: BODY * k, t: BODY * k, b: BODY * k }, g = size * 0.5, h = (size * LINE) / 2;
  for (const a of arrows) {
    const x = a.u[0] * (BODY * k + R * a.r), y = a.u[1] * (BODY * k + R * a.r), [x0, x1] = level(a) ? (x > 0 ? [x, x + g + a.w] : [x - g - a.w, x]) : [x - 6 * k, x + g + a.w];
    e.l = Math.max(e.l, -x0); e.r = Math.max(e.r, x1); e.t = Math.max(e.t, -y + h); e.b = Math.max(e.b, y + h);
  }
  return e;
}
const sized = (s, size, k, R) => { const e = sides(setOut(s, size), size, k, R); return [e.l + e.r + size * 0.4, e.t + e.b + size * 0.4]; };

/** The least, the wanted and the largest size of a star at a letter size, in screen units. */
export function starSize(s, size, k) {
  const [minW, minH] = sized(s, size, k, 50 * k), [w, h] = sized(s, size, k, 90 * k), [maxW, maxH] = sized(s, size, k, 130 * k);
  return { minW, minH, w, h, maxW, maxH };
}

/** {paths, texts} of a star in room {x, y, w, h}. */
export function drawStar(s, room, { item = 0, size = 16, k = 1 } = {}) {
  let R = 130 * k;
  while (R > 30 * k && (([w, h]) => w > room.w + 0.5 || h > room.h + 0.5)(sized(s, size, k, R))) R -= 2 * k;
  const d = kit(room, { item, k, size }), ink = colour(s.color, INK), arrows = setOut(s, size), e = sides(arrows, size, k, R), g = size * 0.5, b = BODY * k;
  const x = room.x + e.l + Math.max(0, (room.w - e.l - e.r) / 2), y = room.y + e.t + Math.max(0, (room.h - e.t - e.b) / 2);
  d.stroke([[x - b, y - b], [x + b, y - b], [x + b, y + b], [x - b, y + b], [x - b, y - b]], ink, { closed: true }); // the pen draws the points it is given: without the first again the body had three sides (macOS, 2026-12-27)
  const tips = arrows.map((a) => { const m = b / Math.max(Math.abs(a.u[0]), Math.abs(a.u[1])), p = [x + a.u[0] * (b + R * a.r), y + a.u[1] * (b + R * a.r)]; d.arrow([x + a.u[0] * m, y + a.u[1] * m], p, ink); return p; });
  arrows.forEach((a, i) => {
    const [px, py] = tips[i], out = a.u[0] >= 0 ? 0 : 1, sx = out ? -1 : 1;
    d.label([a.label], level(a) ? [{ x: px + sx * g, y: py, ax: out }, { x: px, y: py - g, ax: 1 - out, ay: 1 }, { x: px, y: py + g, ax: 1 - out, ay: 0 }] : [{ x: px + g, y: py, ax: 0 }, { x: px - g, y: py, ax: 1 }], ink);
  });
  return { paths: d.paths, texts: d.texts };
}
