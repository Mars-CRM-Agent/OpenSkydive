// A way drawn by hand as arrows with the times written beside it ("t=1s, v=20m/s"). When the working says where the thing is
// at each of these times, it is a track of those places (data-items.js): the planner had put 1 s above 2 s in a throw, and
// the names stood away from the arrows (macOS, 2026-12-27).
import { dataItem, isData, replaced } from "./data-items.js";
import { placesAt } from "./figure-truth.js";
import { near, seg } from "./hand-drawn.js";
import { mathText } from "./mathtext.js";

const LONG = 60, SIDE = 140;
const TIME = /(?:^|[^a-z\d.])t\s*=\s*(\d+(?:\.\d+)?)\s*(?:s(?![a-z])|秒)|^\s*(\d+(?:\.\d+)?)\s*(?:s(?![a-z])|秒)/i;

/** The straight way of two or more arrows end to end, all level or all upright: {k, segs, down}, or null. k: 1 upright, 0 level. */
export function wayOf(items) {
  const arrows = items.map(seg).filter((s) => s && s.it.type === "arrow" && Math.hypot(s.dx, s.dy) >= LONG);
  for (const k of [1, 0]) {
    const on = arrows.filter((s) => (k ? s.dx : s.dy) <= 4), next = (s) => on.find((o) => o !== s && Math.hypot(o.a[0] - s.b[0], o.a[1] - s.b[1]) <= 8 && Math.sign(o.b[k] - o.a[k]) === Math.sign(s.b[k] - s.a[k]));
    const first = on.find((s) => next(s) && !on.some((o) => next(o) === s)), segs = [];
    for (let s = first; s && !segs.includes(s); s = next(s)) segs.push(s);
    if (segs.length > 1) return { k, segs, down: segs[0].b[k] > segs[0].a[k] };
  }
  return null;
}

/** The times written beside the way, in the order they stand along it: [{t, i, it}]. */
export function timesOf(items, way) {
  const at = (it) => (way.down ? 1 : -1) * (way.k ? it.y : it.x), short = (v) => !/\n|\\n/.test(v) && [...v].length <= 24;
  return items.map((it, i) => ({ it, i, m: (it?.type ?? "text") === "text" && Number.isFinite(it?.x) && Number.isFinite(it?.y) && short(String(it.text ?? "")) ? TIME.exec(mathText(String(it.text))) : null }))
    .filter((q) => q.m && way.segs.some((s) => near([q.it.x, q.it.y], s, SIDE))).map((q) => ({ ...q, t: Number(q.m[1] ?? q.m[2]) })).sort((p, q) => at(p.it) - at(q.it));
}

/** Items with such a way as a track of the places the working gives. */
export function trackFromTimes(items) {
  if (!Array.isArray(items) || items.some(isData)) return items;
  const way = wayOf(items), times = way ? timesOf(items, way) : [];
  if (new Set(times.map((q) => q.t)).size < 3 || new Set(times.map((q) => q.t)).size !== times.length) return items;
  const said = placesAt(items), place = (t) => { const v = said.get(t); return v ? (v.size === 1 ? [...v][0] : null) : t === 0 ? 0 : null; };
  const stops = times.map((q) => ({ at: place(q.t), label: String(q.it.text).trim(), t: q.t }));
  if (stops.some((s) => s.at == null) || new Set(stops.map((s) => s.at)).size < stops.length) return items;
  const used = new Set([...way.segs.map((s) => s.i), ...times.map((q) => q.i)]);
  items.forEach((it, i) => { if (["point", "circle"].includes(it?.type) && !it.text && Number.isFinite(it.x) && way.segs.some((s) => near([it.x, it.y], s, 14))) used.add(i); });
  const made = dataItem({ type: "track", dir: way.k ? (way.down ? "down" : "up") : "right", unit: "m", stops: stops.map(({ at, label }) => ({ at, label })), color: way.segs[0].it.color }).item;
  return made ? replaced(items, used, way.segs[0].i, made) : items;
}
