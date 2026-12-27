// A way drawn by hand as arrows with the times written beside it ("t=1s, v=20m/s"). When the working says where the thing is
// at each of these times, it is a track of those places (data-items.js): the planner had put 1 s above 2 s in a throw, and
// the names stood away from the arrows (macOS, 2026-12-27).
import { dataItem, isData, replaced } from "./data-items.js";
import { near, seg } from "./hand-drawn.js";
import { mathText } from "./mathtext.js";
import { placesAt } from "./time-places.js";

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

// Named dots in line with the way, past its tip too: an arrow ended at "1s" with "2s" and "3s" over it (macOS, 2026-12-27).
const TIME0 = /^t[₀-₉]*\s*=\s*\d|^\d+(?:\.\d+)?\s*(?:s(?![a-z])|秒)/i, START = /^(?:t[₀0]?\s*=\s*0|[vh][₀0]\s*=|0\s*(?:s|秒|m)?$|地面|[抛拋]出|起[点點])/i;
// The one upright arrow of the items, as a way.
function alone(items) {
  const up = items.map(seg).filter((s) => s && s.it.type === "arrow" && s.dy >= LONG);
  return up.length === 1 && up[0].dx <= 4 && !up[0].it.text && !up[0].it.label ? { k: 1, segs: up, down: up[0].b[1] > up[0].a[1], one: true } : null;
}
// Three or more dots under each other named by their times, and no arrow: the way they stand along (macOS, 2026-12-27).
export function column(items) {
  const dots = items.map((it, i) => ({ it, i })).filter(({ it }) => it?.type === "point" && Number.isFinite(it.x) && Number.isFinite(it.y) && TIME0.test(mathText(String(it.label ?? it.text ?? ""))));
  if (dots.length < 3 || dots.some(({ it }) => Math.abs(it.x - dots[0].it.x) > 4)) return null;
  const by = dots.toSorted((p, q) => p.it.y - q.it.y), down = START.test(mathText(String(by[0].it.label ?? by[0].it.text)).trim()), [a, b] = down ? [by[0], by.at(-1)] : [by.at(-1), by[0]];
  return Math.abs(b.it.y - a.it.y) < LONG ? null : { k: 1, segs: [{ it: a.it, i: a.i, a: [a.it.x, a.it.y], b: [b.it.x, b.it.y], dx: 0, dy: Math.abs(b.it.y - a.it.y) }], down, one: true };
}
function dotsOf(items, way) {
  const at = (it) => (way.down ? 1 : -1) * (way.k ? it.y : it.x), across = way.k ? 0 : 1, foot = way.segs[0].a;
  return items.map((it, i) => ({ it, i, name: it?.type === "point" && Number.isFinite(it.x) && Number.isFinite(it.y) ? mathText(String(it.label ?? it.text ?? "")).trim() : "" }))
    .filter((q) => q.name && [...q.name].length <= 24 && Math.abs([q.it.x, q.it.y][across] - foot[across]) <= 14)
    .map((q) => { const m = TIME.exec(q.name); return { ...q, t: m ? Number(m[1] ?? m[2]) : near([q.it.x, q.it.y], { a: foot, b: foot }, 14) && START.test(q.name) ? 0 : null }; })
    .filter((q) => q.t != null).sort((p, q) => at(p.it) - at(q.it));
}

/** Items with such a way as a track of the places the working gives. */
export function trackFromTimes(items) {
  if (!Array.isArray(items) || items.some(isData)) return items;
  const way = wayOf(items) ?? alone(items) ?? column(items), beside = way && !way.one ? timesOf(items, way) : [], dots = way && !beside.length ? dotsOf(items, way) : [], times = beside.length ? beside : dots;
  if (new Set(times.map((q) => q.t)).size < 3 || new Set(times.map((q) => q.t)).size !== times.length) return items;
  const said = placesAt(items), place = (t) => { const v = said.get(t); return v ? (v.size === 1 ? [...v][0] : null) : t === 0 ? 0 : null; };
  const all = times.map((q) => ({ at: place(q.t), label: q.name ?? String(q.it.text).trim(), t: q.t })), placed = all.filter((s) => s.at != null);
  // A dot whose place the working does not say is left out beside three that have theirs.
  const stops = dots.length && placed.length >= 3 ? placed : all;
  if (stops.some((s) => s.at == null) || new Set(stops.map((s) => s.at)).size < stops.length) return items;
  const used = new Set([...way.segs.map((s) => s.i), ...times.map((q) => q.i)]);
  items.forEach((it, i) => { if (["point", "circle"].includes(it?.type) && !it.text && Number.isFinite(it.x) && way.segs.some((s) => near([it.x, it.y], s, 14))) used.add(i); });
  items.map(seg).forEach((s) => { if (s && way.one && !s.it.text && !s.it.label && s.dx <= 4 && way.segs.some((w) => near(s.a, w, 24) && near(s.b, w, 24))) used.add(s.i); }); // a line along it, or beside a part of it
  const made = dataItem({ type: "track", dir: way.k ? (way.down ? "down" : "up") : "right", unit: "m", stops: stops.map(({ at, label }) => ({ at, label })), color: way.segs[0].it.color }).item;
  return made ? replaced(items, used, way.segs[0].i, made) : items;
}
