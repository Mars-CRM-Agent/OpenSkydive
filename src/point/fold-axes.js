// The axes of a graph given again as tracks beside it. A planner gave a right graph and with it one track of the times
// and one of the speeds: three figures were laid out, there was "no room", and the next call kept the two tracks and left
// the graph out (macOS, 2026-12-27).
import { num } from "./data-items.js";

const list = (v) => (Array.isArray(v) ? v : []);
const kindOf = (it) => String(it?.type ?? "").toLowerCase();
const labelOf = (s) => (s && typeof s === "object" ? String((Array.isArray(s) ? s[1] : s.label ?? s.text ?? s.name) ?? "") : "").trim();
const valueOf = (s) => (s && typeof s === "object" ? num(Array.isArray(s) ? s[0] : s.at ?? s.value) : num(s));
const UPRIGHT = /^(?:up|down|vertical|向上|向下)$/i;

/** Is a track only numbers: no stretches, and no stop that is called more than its own value? */
export function onlyNumbers(it) {
  const stops = list(it?.stops);
  return stops.length > 1 && !list(it.spans).length && stops.every((s) => valueOf(s) != null && (!labelOf(s) || (/^[-−]?\d+(?:\.\d+)?\s*[a-zA-Z/²°%℃\u4e00-\u9fff]{0,5}$/.test(labelOf(s)) && num(labelOf(s).replace("−", "-").match(/^-?\d+(?:\.\d+)?/)?.[0]) === valueOf(s))));
}

const pointsOf = (it) => {
  const src = it.graph && typeof it.graph === "object" ? it.graph : it, rows = [src.points, ...list(src.lines).map((l) => l?.points)].flatMap(list);
  return rows.map((p) => (Array.isArray(p) ? [num(p[0]), num(p[1])] : [num(p?.x), num(p?.y)])).filter((p) => p.every((v) => v != null));
};

/** Which axis of the points a track is, "x", "y" or null. */
function axisOf(track, points) {
  const at = list(track.stops).map(valueOf).filter((v) => v), dir = track.dir ?? track.direction;
  const has = (k) => points.length > 1 && at.length && at.every((v) => points.some((p) => Math.abs(p[k] - v) < 1e-9));
  if (dir != null) { const k = UPRIGHT.test(String(dir)) ? 1 : 0; return has(k) ? "xy"[k] : null; }
  return has(0) === has(1) ? null : has(0) ? "x" : "y";
}

/** The items with such tracks put into the graph, as its names and units; {type: "span"} in its two uses as a track. */
export function foldAxes(items) {
  const all = list(items).map((it) => (kindOf(it) !== "span" ? it : Array.isArray(it.stops) ? { ...it, type: "track" } : num(it.from ?? it.at) != null && num(it.to) != null ? { type: "track", from: it.from ?? it.at, to: it.to, label: it.label ?? it.text } : it));
  const tracks = all.filter((it) => kindOf(it) === "track" && onlyNumbers(it));
  if (!tracks.length) return all;
  const graphs = all.filter((it) => kindOf(it) === "graph" || (it?.type == null && it?.graph)), strokes = all.filter((it) => ["polyline", "line"].includes(kindOf(it)) && pointsOf(it).length > 1);
  const home = graphs.length === 1 ? graphs[0] : !graphs.length && strokes.length === 1 ? strokes[0] : null;
  if (!home) return all;
  const of = new Map(tracks.map((t) => [t, axisOf(t, pointsOf(home))]).filter(([, k]) => k)), sides = [...of.values()];
  // A stroke is a graph only with both of its axes beside it.
  if (!of.size || new Set(sides).size !== sides.length || (home === strokes[0] && sides.length < 2)) return all;
  const out = { ...home, type: "graph" };
  for (const [t, k] of of) {
    const said = t.name ?? t.title ?? t.label, unit = t.unit ?? list(t.stops).map((s) => /\d\s*([a-zA-Z/²°%℃]+)$/.exec(labelOf(s))?.[1]).find(Boolean), had = [`${k}name`, `${k}label`, `${k}Name`, `${k}Label`, `${k}_name`, `${k}_label`, `${k}Axis`, k].some((f) => home[f] != null);
    if (!had && said) out[`${k}name`] = said;
    if (!had && unit != null && home[`${k}unit`] == null) out[`${k}unit`] = unit;
  }
  return all.filter((it) => !of.has(it)).map((it) => (it === home ? out : it));
}

/** Are the only figures the two axes of a graph, without its line? items: as made by dataItem. */
export function axesAlone(items) {
  const t = list(items).filter((it) => it?.type === "track");
  return t.length === 2 && t.every(onlyNumbers) && t.filter((it) => UPRIGHT.test(it.dir)).length === 1 && !items.some((it) => ["graph", "polyline", "line", "axes"].includes(it?.type));
}
