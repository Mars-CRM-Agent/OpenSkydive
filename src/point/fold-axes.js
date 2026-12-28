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

// "v/(m/s)", "v (m/s)": an axis by its name.
const AXIS = /^\s*([a-zA-Z]{1,2}|[\u4e00-\u9fff]{1,4})\s*(?:\/\s*\(?|[(（])\s*([a-zA-Z°%℃][\w/·²³°%℃]*)\s*[)）]?\s*$/;

/** A stroke in values beside its axis of times, the other axis only a name without a place: the line was not drawn and the run said it was (macOS, 2026-12-27). */
function oneAxis(all, tracks, line) {
  const pts = pointsOf(line), t = tracks[0], loose = (it) => ["text", ""].includes(kindOf(it)) && it?.text != null && it.x == null && it.q == null, name = all.find((it) => loose(it) && AXIS.test(String(it.text)));
  if (tracks.length !== 1 || !name || pts.length < 3 || UPRIGHT.test(String(t.dir ?? "")) || pts.some((p, i) => i && p[0] < pts[i - 1][0]) || pts.flat().some((v) => Math.abs(v) > 60) || !list(t.stops).every((s) => pts.some((p) => Math.abs(p[0] - valueOf(s)) < 1e-9))) return null;
  const [, yname, yunit] = AXIS.exec(String(name.text)), x = AXIS.exec(String(t.name ?? t.title ?? t.label ?? "")), number = (it) => loose(it) && /^\s*[-−]?\d+(?:\.\d+)?\s*$/.test(String(it.text)) && pts.some((p) => p[1] === num(String(it.text).replace("−", "-").trim()));
  const graph = { ...line, type: "graph", points: pts, yname, yunit, ...(x ? { xname: x[1], xunit: x[2] } : t.name && { xname: t.name }) };
  return all.filter((it) => it !== t && it !== name && !number(it)).map((it) => (it === line ? graph : it));
}

/** A stroke in places of the picture over its axis of times, and one number written at the height of a corner: its values follow, twice told so in vain by the planner (macOS, 2026-12-27). */
function overAxis(all, tracks, line) {
  const pts = pointsOf(line), t = tracks[0], at = list(t.stops).map(valueOf).toSorted((a, b) => a - b), texts = all.filter((it) => ["text", ""].includes(kindOf(it)) && it?.text != null && Number.isFinite(it.y) && it.q == null);
  if (tracks.length !== 1 || pts.length < 3 || UPRIGHT.test(String(t.dir ?? "")) || pts.some((p, i) => i && p[0] <= pts[i - 1][0]) || at.some((v) => v == null)) return null;
  const xs = at.length === pts.length - 1 && at[0] > 0 ? [0, ...at] : at, [a, b] = [pts[0][0], pts.at(-1)[0]], foot = Math.max(...pts.map((p) => p[1]));
  if (xs.length !== pts.length || xs.some((v, i) => Math.abs((v - xs[0]) / (xs.at(-1) - xs[0]) - (pts[i][0] - a) / (b - a)) > 0.05)) return null;
  const value = (it) => (/^\s*\d+(?:\.\d+)?\s*$/.test(String(it.text)) ? Number(it.text) : null), marks = texts.filter((it) => value(it) > 0 && pts.some((p) => Math.abs(p[1] - it.y) <= 15 && foot - p[1] > 30));
  const name = texts.find((it) => AXIS.test(String(it.text)) || /^\s*[a-zA-Z]\s*$/.test(String(it.text)));
  if (marks.length !== 1 || !name) return null;
  const top = pts.reduce((p, q) => (Math.abs(q[1] - marks[0].y) < Math.abs(p[1] - marks[0].y) ? q : p))[1], unit = value(marks[0]) / (foot - top), said = AXIS.exec(String(name.text)), x = AXIS.exec(String(t.name ?? t.title ?? t.label ?? ""));
  const graph = { ...line, type: "graph", points: pts.map((p, i) => [xs[i], Math.round((foot - p[1]) * unit * 100) / 100]), yname: said?.[1] ?? String(name.text).trim(), ...(said && { yunit: said[2] }), ...(x ? { xname: x[1], xunit: x[2] } : t.name && { xname: t.name }) };
  return all.filter((it) => it !== t && it !== name && it !== marks[0]).map((it) => (it === line ? graph : it));
}

/** The items with such tracks put into the graph, as its names and units; {type: "span"} in its two uses as a track. */
export function foldAxes(items) {
  // Two axes given as {name, unit, dir, stops} without a type stood beside each other, the line left out (macOS, 2026-12-27).
  const all = list(items).map((it) => (it?.type == null && Array.isArray(it?.stops) && !it.graph && (it.track == null || it.track === true) ? { ...it, type: "track", track: undefined } : it)).map((it) => (kindOf(it) !== "span" ? it : Array.isArray(it.stops) ? { ...it, type: "track" } : num(it.from ?? it.at) != null && num(it.to) != null ? { type: "track", from: it.from ?? it.at, to: it.to, label: it.label ?? it.text } : it));
  const tracks = all.filter((it) => kindOf(it) === "track" && onlyNumbers(it));
  if (!tracks.length) return all;
  const graphs = all.filter((it) => kindOf(it) === "graph" || (it?.type == null && it?.graph)), strokes = all.filter((it) => ["polyline", "line"].includes(kindOf(it)) && pointsOf(it).length > 1);
  const home = graphs.length === 1 ? graphs[0] : !graphs.length && strokes.length === 1 ? strokes[0] : null;
  if (!home) return all;
  const of = new Map(tracks.map((t) => [t, axisOf(t, pointsOf(home))]).filter(([, k]) => k)), sides = [...of.values()];
  const lone = home === strokes[0] ? oneAxis(all, tracks, home) ?? overAxis(all, tracks, home) : null;
  if (lone) return lone;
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

// The track that has all named places of a track of bare numbers: A, B and C, and once more −3, 0, 1 and 5 (macOS, 2026-12-27).
const within = (at, bare, homes) => (bare ? [...homes].find(([k]) => { const v = k.split(",").map(Number); return v.length > 1 && v.every((q) => at.includes(q)) && Math.min(...at) === v[0] && Math.max(...at) === v.at(-1); })?.[1] : null);

/** The same places given as two tracks, one with the words and one with the stretches or only the numbers, are one: there was "no room" for both (macOS, 2026-12-27). */
export function foldSame(items) {
  const body = (it) => (it?.track && typeof it.track === "object" && !Array.isArray(it.track) ? it.track : kindOf(it) === "track" ? it : null), out = [], homes = new Map();
  for (const it of list(items)) {
    const t = body(it), at = list(t?.stops).map(valueOf), key = at.length > 1 && at.every((v) => v != null) ? at.toSorted((a, b) => a - b).join() : null, n = key ? homes.get(key) ?? within(at, onlyNumbers(it), homes) : null;
    if (n == null) { if (key) homes.set(key, out.length); out.push(it); continue; }
    if (homes.get(key) == null) continue; // numbers only: nothing new is said
    const one = body(out[n]), words = (q) => list(q.stops).map(labelOf).join("").length, spans = [...list(one.spans), ...list(t.spans)];
    out[n] = { ...t, ...one, type: "track", stops: words(t) > words(one) ? t.stops : one.stops, ...(spans.length && { spans }) };
  }
  return out;
}

/** Three or more points that carry their values, {type: "point", at: 25, label: "t=1s"}, are the places of one track: they came as loose dots with two arrows (macOS, 2026-12-27). */
export function foldPoints(items) {
  const all = list(items), dots = all.filter((it) => kindOf(it) === "point" && num(it.at) != null && labelOf(it)), at = new Set(dots.map((d) => num(d.at)));
  if (at.size < 3 || at.size !== dots.length || all.some((it) => ["track", "graph", "axes", "polygon", "polyline"].includes(kindOf(it)) || it?.track || it?.graph)) return all;
  const by = dots.toSorted((p, q) => num(p.at) - num(q.at)), [p, q] = [by[0], by.at(-1)], dx = Math.abs(num(q.x) - num(p.x)), rise = num(p.y) - num(q.y);
  const track = { type: "track", dir: !(Math.abs(rise) > dx) ? "right" : rise > 0 ? "up" : "down", stops: by.map((d) => ({ at: num(d.at), label: labelOf(d) })) };
  return all.filter((it) => it === dots[0] || !(dots.includes(it) || (["arrow", "line"].includes(kindOf(it)) && !labelOf(it)))).map((it) => (it === dots[0] ? track : it));
}

/** Arrows and rings placed by the values of the track beside them, {from: [0, 450], to: [180, 450]} where its stops are at 0, 180 and 300: they are its stretches, and stood on the question's text (macOS, 2026-12-27). */
export function foldWays(items) {
  const all = list(items), tracks = all.filter((it) => kindOf(it) === "track" && Array.isArray(it.stops));
  if (tracks.length !== 1 || UPRIGHT.test(String(tracks[0].dir ?? "")) || all.some((it) => ["graph", "axes"].includes(kindOf(it)))) return all;
  const t = tracks[0], at = list(t.stops).map(valueOf), on = (p) => Array.isArray(p) && at.includes(num(p[0]));
  const ways = all.filter((it) => ["arrow", "line"].includes(kindOf(it)) && on(it.from) && on(it.to) && it.from[0] !== it.to[0]), ends = ways.flatMap((w) => [w.from, w.to]);
  if (ways.length < 2 || new Set(ends.map((p) => p[0])).size < 3 || ends.some((p) => p[1] !== ends[0][1])) return all;
  const spot = (it) => ["point", "circle"].includes(kindOf(it)) && at.includes(num(it.x)) && num(it.y) === num(ends[0][1]);
  const spans = ways.filter(labelOf).map((w) => ({ from: Math.min(w.from[0], w.to[0]), to: Math.max(w.from[0], w.to[0]), label: labelOf(w) }));
  return all.filter((it) => !ways.includes(it) && !spot(it)).map((it) => (it === t ? { ...t, spans: list(t.spans).length ? t.spans : spans } : it));
}

// A line of numbers that are neither the axes' values nor places in the picture, [[20, 10, 0.5], [0, 20, 4.5]], is none (macOS, 2026-12-27).
const tiny = (it) => (it.points ?? [it.from, it.to]).every((p) => list(p).slice(0, 2).every((v) => Math.abs(num(v) ?? 0) <= 60));

/** Are the only figures the two axes of a graph, without its line? items: as made by dataItem. */
export function axesAlone(items) {
  const t = list(items).filter((it) => it?.type === "track");
  return t.length === 2 && t.every(onlyNumbers) && t.filter((it) => UPRIGHT.test(it.dir)).length === 1 && !items.some((it) => ["graph", "axes"].includes(it?.type) || (["polyline", "line"].includes(it?.type) && !tiny(it)));
}
