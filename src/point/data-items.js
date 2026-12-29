// Figures given as data (docs/screen-board.md). A planner that drew a graph stroke by stroke got it wrong in a new way in
// every take: the line left its axes, ran through them, had no numbers or went over the browser's toolbar (macOS,
// 2026-12-26). Here it gives the values only: graph (points, names, units) and track (places along a path, by value).
// Scale, axes, numbers and the place on the screen are the program's (chart.js, track.js, lay-out.js).
import { byFormula, measured } from "./graph-formula.js";
import { mathText } from "./mathtext.js";

export const num = (v) => (typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "string" && /^\s*[-−+]?\d+(\.\d+)?\s*[^\d\s]*\s*$/.test(v) ? Number.parseFloat(v.replace("−", "-")) : null);
const words = (...vs) => { for (const v of vs) { if (typeof v === "string" && v.trim()) return v.trim(); if (typeof v === "number") return String(v); } return ""; };
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const first = (o, keys) => keys.map((k) => o?.[k]).find((v) => v != null);
const KIND = { graph: "graph", chart: "graph", plot: "graph", track: "track", path: null, numberline: "track", number_line: "track", timeline: "track", scale: "track" };

/** Is an item figure data, already in the one form below? */
export const isData = (it) => it?.type === "graph" || it?.type === "track" || it?.type === "star";

// A name or a unit is a few words on one line. The rest of the working got into one, "y = 20\\n\\Delta h = 25", and stood
// after every number (Windows, 2026-12-26).
const COUNT = /^(?:点|點|个|個|格|单位|單位|位置|高度|距离|距離|时间|時間|位移|路程|points?|units?|height|distance|time|position|length)$/i; // no unit: "−3 点" stood on a number line (macOS, 2026-12-27)
const nameOf = (v) => words(v).split(/\\n(?![a-z])|\n/)[0].trim();
const unitOf = (v) => { const u = words(v).replace(/^\s*[(（[]\s*([^()（）]*?)\s*[)）\]]\s*$/, "$1"); return /[^\d\s.]/.test(u) && !COUNT.test(u) && !/[=\n]|\\n(?![a-z])/.test(u) && [...u].length <= 16 ? u : ""; };

// "t (s)" from a name and a unit; a name that has its unit keeps it.
function axisName(o, k) {
  const side = o[k] && typeof o[k] === "object" && !Array.isArray(o[k]) ? o[k] : o[`${k}Axis`] && typeof o[`${k}Axis`] === "object" ? o[`${k}Axis`] : {};
  const name = nameOf(words(side.name, side.label, side.title, o[`${k}name`], o[`${k}label`], o[`${k}_name`], o[`${k}_label`], o[`${k}Name`], o[`${k}Label`], o[k])), unit = unitOf(words(side.unit, o[`${k}unit`], o[`${k}_unit`], o[`${k}Unit`]));
  return axis(name || k, unit, { bare: !name });
}
export const axis = (name, unit, more = {}) => ({ name, unit: !!unit || /[(（/]/.test(name), text: unit && !name.includes(unit) ? `${name} (${unit})` : name, ...(more.bare && { bare: true, of: unit }) });

// One data point: [x, y], {x, y}, or an object of two numbers ({t: 0, v: 20}); its label when it has one.
function dataPoint(p) {
  if (Array.isArray(p)) { const x = num(p[0]), y = num(p[1]); return x == null || y == null ? null : { x, y, label: words(typeof p[2] === "string" ? p[2] : "") }; }
  if (!p || typeof p !== "object") return null;
  const own = Object.entries(p).filter(([k, v]) => !/label|text|name|open|color/i.test(k) && num(v) != null).map(([, v]) => num(v));
  const x = num(p.x) ?? own[0], y = num(p.y) ?? own[1];
  return x == null || y == null ? null : { x, y, label: words(p.label, p.text, p.name), open: p.open === true };
}

// Twelve points along a line that turns once hid where it turns: only the turns of a line of straight parts are kept (macOS, 2026-12-27).
function turns(points) {
  if (points.length < 8) return points;
  const span = (k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k])) || 1, [w, h] = [span(0), span(1)];
  const kept = points.filter((p, i) => { const a = points[i - 1], b = points[i + 1]; return !a || !b || Math.abs(((p[0] - a[0]) / w) * ((b[1] - p[1]) / h) - ((p[1] - a[1]) / h) * ((b[0] - p[0]) / w)) > 1e-6; });
  return kept.length > 2 && kept.length <= 6 ? kept : points;
}

function graph(o, i, said = "") {
  const src = list(first(o, ["lines", "series", "curves", "data"])), nested = src.length && src.every((l) => l && typeof l === "object" && !Array.isArray(l) && Array.isArray(first(l, ["points", "data"])));
  const lines = (nested ? src : [{ points: first(o, ["points", "data", "lines", "series"]), label: words(o.label, o.formula) }]).map((l) => {
    const points = list(first(l, ["points", "data"])).map(dataPoint).filter(Boolean);
    return { points: turns(points.map((p) => [p.x, p.y]).slice(0, 600)), label: words(l.label, l.name, l.formula), color: l.color, dashed: l.dashed === true, named: points.filter((p) => p.label) };
  }).filter((l) => l.points.length > 1 && new Set(l.points.map(String)).size > 1);
  if (!lines.length) return { problem: `item ${i + 1} (graph) needs points: 2 or more [x, y] in the values of the two quantities` };
  // The equation given beside the only line, {lines: [{points}], label: "y = x^2"}, is the line's: it was left out (macOS, 2026-12-27).
  if (nested && lines.length === 1 && !lines[0].label) lines[0].label = [o.label, o.formula, o.title].map((t) => words(t)).find((t) => /=/.test(t)) ?? "";
  // "s(km)" on the only line is the name of the upright axis: it stood beside an axis called y (macOS, 2026-12-27).
  if (lines.length === 1 && /^\s*[^\d\s=(（/]{1,6}\s*[(（/]\s*[^\s=)）]{1,8}\s*[)）]?\s*$/.test(lines[0].label) && axisName(o, "y").bare) { o = { ...o, yname: lines[0].label }; lines[0].label = ""; }
  // The name of an axis on the line as well: "v(m/s)" stood by the graph of a car (macOS, 2026-12-27).
  const axes = [axisName(o, "x").text, axisName(o, "y").text].map((t) => t.replace(/\s+/g, ""));
  for (const l of lines) if (/[(（/]/.test(l.label) && axes.includes(l.label.replace(/\s+/g, ""))) l.label = "";
  const marks = [...list(first(o, ["marks", "labels"])).map(dataPoint).filter(Boolean), ...lines.flatMap((l) => l.named)].slice(0, 12);
  for (const l of lines) delete l.named;
  return { item: { type: "graph", xAxis: axisName(o, "x"), yAxis: axisName(o, "y"), lines: byFormula(lines, o, said, measured(axisName(o, "x")) || measured(axisName(o, "y"))).slice(0, 6), marks, ...(words(o.title, nested && o.label, nested && o.text) && { title: words(o.title, nested && o.label, nested && o.text) }), ...(o.color && { color: o.color }) } };
}

const DIR = { down: "down", vertical: "down", 向下: "down", up: "up", 向上: "up", left: "left", 向左: "left" };
export const TIME_UNIT = "(?:s|sec|seconds?|min|minutes?|h|hours?|秒|分|分钟|分鐘|小时|小時)", IS_TIME = new RegExp(`^\\s*${TIME_UNIT}\\s*$`, "i");
export const TIME_NAME = new RegExp(`^\\s*(?:t(?![a-z])|time|时间|時間|时刻|時刻)|(?:[(（]|(?<!(?:^|[^a-z])[kcdm]?m\\s*)/)\\s*${TIME_UNIT}\\s*[)）]?\\s*$`, "i"); // "v (m/s)" is no time
const CLOCK = new RegExp(`(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*${TIME_UNIT}(?![a-z²])`, "i");
const WHERE = "its stops are times, so places on the way would stand equally far apart: at is each place's distance or height (a number of metres), its label says the time and the value. Only a timeline of events keeps its times, with dir \"right\"";
const FAR = /([-−]?\d+(?:\.\d+)?)\s*(km|cm|mm|m)(?![\w/²])/, ZERO = /(?:^|[^a-z])[hsxy][₀-₉\d]*\s*=\s*(0)(?![\d.])/i, START = /(?:^|[^a-z])t[₀0]?\s*=\s*0(?![\d.])/i;
// Times whose labels say how far it is by then, "t=2 s, h=20 m", are places at those distances: {stops, spans, unit}, or null.
// One place without its distance, "t=3s (highest point)", is left out when three others have theirs.
function farOf(all, spans, clock = "s") {
  const has = (q) => FAR.test(mathText(q.label)) || ZERO.test(mathText(q.label)), stops = all.filter(has).length >= 3 ? all.filter((q) => has(q) || spans.some((s) => s.from === q.at || s.to === q.at)) : all;
  const far = stops.map((q) => { const t = mathText(q.label), m = FAR.exec(t) ?? ZERO.exec(t); return m && { v: num(m[1]), u: m[2] }; }), units = new Set(far.map((m) => m?.u).filter(Boolean));
  if (far.some((m) => !m) || units.size !== 1 || new Set(far.map((m) => m.v)).size !== stops.length) return null;
  const to = (t) => far[stops.findIndex((q) => q.at === t)].v;
  return { unit: [...units][0], stops: stops.map((q, k) => ({ at: far[k].v, label: mathText(q.label).replace(/^\s*(\d+(?:\.\d+)?)(?=\s*[(（,，:：])/, (m, v) => (Number(v) === q.at ? `${v} ${clock}` : m)) })), spans: spans.map((s) => ({ ...s, from: to(s.from), to: to(s.to) })) };
}
// The letter O for a nought before a unit: "t=0s, v=0, O m" had a "0 m" beside it (macOS, 2026-12-27).
const nought = (l) => l.replace(/(^|[\s,，(（=])[Oo](?=\s*(?:km|cm|mm|m|s|min)(?![\w/]))/g, "$10").replace(/([(（][^()（）]*[a-z][^()（）]*[)）])[a-z]{2,3}\s*$/i, "$1").replace(/^(\s*\d+(?:\.\d+)?\s*(?:km|cm|mm|m))\s+(?=(?:t\s*=\s*)?\d+(?:\.\d+)?\s*(?:s|秒)(?![\w/]))/, "$1, "); // "t=2s (h=20m)fw" as well; "40 m 2s" is two values, and stood beside another "40 m"
// A track without a direction goes the way the request says: a fall came with none and lay level (Windows, 2026-12-26).
// "Δh = 15 m" from 25 to 40 says that the places are metres: a throw stood without its heights (macOS, 2026-12-27).
const wayUnit = (spans) => { for (const s of spans) { const m = /(?:^|=)\s*(\d+(?:\.\d+)?)\s*(km|cm|mm|m)\s*$/.exec(mathText(s.label ?? "")); if (m && Number(m[1]) === Math.abs(s.to - s.from)) return m[2]; } return ""; };
const way = (said) => (/上抛|上拋|竖直向上|豎直向上|上升|\b(?:upwards?|rises?|rising)\b/i.test(said) ? "up" : /下落|落体|落體|坠|墜|下降|\b(?:falls?|falling|drops?|dropped|downwards?)\b/i.test(said) ? "down" : "right");
// "down, 0 s, 0 m" is down: the words after it laid a fall level (macOS, 2026-12-27).
const dirOf = (o) => DIR[/^\s*([a-z]+|[\u4e00-\u9fff]+)/i.exec(String(o.dir ?? o.direction ?? ""))?.[1].toLowerCase()];
function track(o, i, first1, request = "") {
  const at = (s) => (s && typeof s === "object" ? num(first(s, ["at", "value", "position", "pos", "x", "y", "s", "h"])) : num(s));
  const stops = list(first(o, ["stops", "points", "marks", "positions", "ticks"])).map((s) => (Array.isArray(s) ? { at: num(s[0]), label: words(s[1]) } : { at: at(s), label: nought(s && typeof s === "object" ? words(s.label, s.text, s.name) : "") })).filter((s) => s.at != null);
  const rows = list(first(o, ["spans", "segments", "ranges", "intervals"]) ?? (num(o.from) != null && num(o.to) != null && (stops.length < 2 || [o.from, o.to].every((v) => stops.some((q) => q.at === num(v)))) ? { from: o.from, to: o.to, label: o.label } : null)).map((s) => (Array.isArray(s) ? { from: num(s[0]), to: num(s[1]), label: words(s[2]) } : { from: num(first(s, ["from", "start"])), to: num(first(s, ["to", "end"])), label: words(s?.label, s?.text, s?.name) })).filter((s) => s.from != null && s.to != null);
  // Places without names and "t=0s", "t=1s" and "t=2s" on the stretches after them: the times are the places' (macOS, 2026-12-27).
  const times = rows.map((s) => Number(CLOCK.exec(s.label)?.[1] ?? (START.test(s.label) ? 0 : NaN)));
  if (stops.length > 2 && (stops.every((q) => !q.label) || (stops.every((q) => !CLOCK.test(q.label)) && rows.every((s) => /^\s*(?:t\s*=\s*)?\d+(?:\.\d+)?\s*(?:s|秒)\s*$/i.test(s.label)))) && rows.length >= stops.length - 1 && times[0] === 0 && rows.every((s, n) => s.from === stops[n]?.at && (!n || times[n] > times[n - 1]))) for (const [n, s] of rows.splice(0).entries()) stops[n].label = [s.label, stops[n].label].filter(Boolean).join(", ");
  // The places' own times said again on stretches of other lengths, "t=1s, h=5m" from 2.2 to 8.9, are no stretches.
  const clocks = stops.map((q) => Number(CLOCK.exec(q.label)?.[1] ?? (START.test(q.label) ? 0 : NaN)));
  if (rows.length > 2 && rows.length === stops.length && rows.every((s, n) => /^\s*(?:t\s*=\s*)?\d/i.test(s.label) && times[n] === clocks[n]) && rows.some((s) => [s.from, s.to].some((v) => !stops.some((q) => q.at === v)))) rows.length = 0;
  const spans = rows.filter((s) => s.from !== s.to).slice(0, 6);
  // A fall of one stretch "from 2 to 3" says nowhere how far it is (macOS, 2026-12-27).
  if (first1 && !stops.length && ["down", "up"].includes(dirOf(o) ?? way(request)) && !unitOf(o.unit)) return { problem: `item ${i + 1} (track) needs its stops: every place named in the working, {at: its distance or height as a number, label: the time and the value}` };
  // A stretch from 2 to 3 where "h=20m (t=2s)" is at 20 and "h=45m (t=3s)" at 45 is between those two: it was a speck at 2 m (Windows, 2026-12-27).
  for (const s of spans) { const ends = [s.from, s.to], at1 = ends.map((v) => stops[clocks.indexOf(v)]?.at); if (ends.some((v) => !stops.some((q) => q.at === v)) && at1.every((v) => v != null) && at1[0] !== at1[1]) [s.from, s.to] = at1; }
  for (const s of spans) for (const v of [s.from, s.to]) if (!stops.some((q) => q.at === v)) stops.push({ at: v, label: "" });
  if (new Set(stops.map((s) => s.at)).size < 2) return { problem: `item ${i + 1} (track) needs stops: 2 or more {at: a number, label}` };
  // "unit: 40" was written after each number (macOS, 2026-12-26). A name in seconds with the unit m is an axis of times.
  // "Δh = 25" at 25 between 20 and 45 is the stretch from one to the other, not a place (macOS, 2026-12-27).
  for (const q of stops.filter((s) => /^\s*\$?\s*(?:\\+Delta|[Δ∆△])/.test(s.label))) {
    const far = stops.filter((b) => b !== q && stops.some((a) => a !== q && a !== b && Math.abs(b.at - a.at - q.at) < 1e-9)).sort((a, b) => b.at - a.at)[0], from = far && stops.find((a) => a !== q && Math.abs(far.at - a.at - q.at) < 1e-9);
    if (!from || from.at === 0) continue;
    stops.splice(stops.indexOf(q), 1);
    if (!spans.some((s) => Math.min(s.from, s.to) === from.at && Math.max(s.from, s.to) === far.at)) spans.push({ from: from.at, to: far.at, label: q.label });
  }
  const said = nameOf(words(o.name, o.title)).replace(/^\s*([hsxy])\s+(km|cm|mm|m)\s*$/, "$1 ($2)").replace(/^\s*(?:number\s*line|time\s*line|数轴|數軸|时间轴|時間軸)\s*$/i, "").replace(/^.*[=≈]\s*[-−]?\d.*$/s, "") /* "v₀=30m/s" is the start's, and stood at the top of a throw */, only = /^\s*[(（][^()（）]*[)）]\s*$/.test(said), clock = stops.every((q) => { const m = CLOCK.exec(q.label); return m ? Number(m[1]) === q.at : q.at === 0 && START.test(q.label); }), far = (clock || TIME_NAME.test(said) || IS_TIME.test(unitOf(o.unit))) && farOf(stops, spans, IS_TIME.test(unitOf(o.unit)) ? unitOf(o.unit) : /[(（/]\s*([a-z]+)\s*[)）]?\s*$/i.exec(said)?.[1]); // clock: "2s (40m, 10m/s)" at 2 with the unit m stood at "2 m" (macOS, 2026-12-27)
  if (far) { stops.splice(0, stops.length, ...far.stops); spans.splice(0, spans.length, ...far.spans); }
  // "高度 (m)" with the unit "s": the name's own unit counts.
  // Places that are times by their labels are no heights, whatever the name says.
  const of = (/[(（]\s*(?:[hsxy]\s*\/\s*)?([a-zA-Z℃°%²³/]{1,5})\s*[)）]\s*$/.exec(said) ?? /^[a-zA-Z\u4e00-\u9fff]{1,4}\s*\/\s*(km|cm|mm|m)\s*$/.exec(said))?.[1], name = far || only || (clock && of && !IS_TIME.test(of)) ? "" : said, own = (name || (only && !far)) && of, /* a name "(m)" is a unit */ given = far ? far.unit : own || unitOf(o.unit) || wayUnit(spans), timed = TIME_NAME.test(name) || IS_TIME.test(given) || (clock && !far);
  // "t=1s" at 10, "t=2s" at 20 and "t=3s" at 30 of a fall are its times over again, at equal distances (macOS, 2026-12-27).
  const paces = stops.filter((q) => q.at !== 0).map((q) => q.at / (Number(CLOCK.exec(q.label)?.[1]) || NaN));
  if (first1 && !unitOf(o.unit) && paces.length >= 2 && stops.every((q) => !FAR.test(mathText(q.label))) && paces.every((v) => Math.abs(v - paces[0]) < 1e-9) && ["down", "up"].includes(dirOf(o) ?? way(request))) return { problem: `item ${i + 1} (track): ${WHERE}` };
  let dir = dirOf(o) ?? (timed || (o.dir ?? o.direction) != null ? "right" : way(request));
  const upright = dir === "down" || dir === "up", bare = (o.dir ?? o.direction) == null, unit = timed && !IS_TIME.test(given) ? "" : given;
  // Down with 0, −20 and −45 is as far down as that: the start stood at the bottom of a fall (macOS, 2026-12-27).
  if (dir === "down" && stops.every((s) => s.at <= 0)) for (const o1 of [...stops, ...spans]) for (const k of ["at", "from", "to"]) if (o1[k]) o1[k] = -o1[k];
  // A fall drawn over 0, 1, 2 and 3 s has its places at equal distances: back once, then it is an axis of time.
  // One with no direction given is asked about as well: seconds of a fall came as a level row (macOS, 2026-12-27).
  if (timed && (upright || bare)) { if (first1) return { problem: `item ${i + 1} (track): ${WHERE}` }; dir = "right"; }
  // Heights 0, 5 and 10 of no unit are made up for "thrown", "rising" and "highest": the names say it all.
  const made = !timed && upright && !unit && !/[(（/]/.test(name) && stops.every((s) => s.label);
  return { item: { type: "track", dir, name, unit, ...(made && { bare: true }), stops: stops.sort((a, b) => a.at - b.at).slice(0, 16), spans, ...(o.color && { color: o.color }) } };
}

// What an item without a type is by its fields: a graph has points or lines and named axes, a track has stops. The points
// alone were drawn as a small stroke over the menu bar, in the pixels of the screen (macOS, 2026-12-26).
const AXES = ["xname", "yname", "xunit", "yunit", "xlabel", "ylabel", "xAxis", "yAxis", "x_name", "y_name", "x_label", "y_label", "xName", "yName", "xUnit", "yUnit", "xLabel", "yLabel"];
function byFields(raw) {
  if ((raw.type != null && raw.type !== "polyline") || raw.on === "axes" || raw.text && raw.type != null) return null;
  if (AXES.some((k) => raw[k] != null) && ["points", "lines", "series", "curves", "data"].some((k) => Array.isArray(raw[k]))) return "graph";
  return raw.type == null && Array.isArray(raw.stops) ? "track" : null;
}

/** Names given beside a number line as places, {at: -3, label: "A"}, go to its stops: A, B and C stood in a column under the working (macOS, 2026-12-27). */
function foldNames(list) {
  const home = list.find((it) => KIND[String(it?.type ?? "").toLowerCase()] === "track" && Array.isArray(it.stops)) ?? list.find((it) => it && it.type == null && Array.isArray(it.stops)), name = (it) => words(it.label, it.text, it.name);
  const loose = home ? list.filter((it) => it && it !== home && !Array.isArray(it) && [undefined, null, "point", "stop", "mark"].includes(it.type) && num(it.at) != null && it.x == null && it.from == null && name(it)) : [];
  if (!loose.length) return list;
  const stops = home.stops.map((s) => { const at = num(typeof s === "object" ? s?.at : s), l = loose.find((q) => num(q.at) === at), was = words(s?.label); return l ? { at, label: !was || num(was) === at ? `${name(l)}(${String(at).replace("-", "−")})` : `${name(l)} ${was}` } : s; });
  const made = { ...home, stops: [...stops, ...loose.filter((q) => !stops.some((s) => num(typeof s === "object" ? s?.at : s) === num(q.at))).map((q) => ({ at: num(q.at), label: name(q) }))] };
  return list.filter((it) => !loose.includes(it)).map((it) => (it === home ? made : it));
}

/** Stretches given as tracks of their own, {type: "track", from: 2, to: 3, label}, go to the track with the stops; sent back, the planner answered nothing (macOS, 2026-12-27). */
export function foldSpans(all) {
  const list = foldNames(all).map((it) => (it && typeof it === "object" && !Array.isArray(it) && it.type == null && it.shape == null && it.text == null && !it.track && (Array.isArray(it.stops) || (Array.isArray(it.spans) && (it.dir ?? it.unit) != null)) ? { ...it, type: "track" } : it));
  const kind = (it) => KIND[String(it?.type ?? "").toLowerCase()] === "track", stops = (it) => ["stops", "points", "marks", "positions", "ticks"].some((k) => Array.isArray(it[k])), home = list.find((it) => kind(it) && stops(it));
  const inner = (it) => (home && it !== home && kind(it) && !stops(it) && Array.isArray(it.spans) ? it.spans.filter((s) => num(s?.from) != null && num(s?.to) != null) : []);
  const loose = list.filter((it) => home && kind(it) && !stops(it) && ((num(it.from) != null && num(it.to) != null) || inner(it).length));
  // One beside it that has neither places nor a stretch, {at: 0, label: "3 h"}, is nothing to draw: a good track went back for it (macOS, 2026-12-27).
  const empty = (it) => home && it !== home && kind(it) && !stops(it) && !loose.includes(it) && !it.track;
  if (list.some(empty)) return foldSpans(list.filter((it) => !empty(it)));
  return loose.length ? list.filter((it) => !loose.includes(it)).map((it) => (it === home ? { ...it, spans: [...(Array.isArray(it.spans) ? it.spans : []), ...loose.flatMap((q) => (inner(q).length === 1 ? [{ ...inner(q)[0], label: inner(q)[0].label ?? inner(q)[0].text ?? q.label ?? q.text }] : inner(q).length ? inner(q) : [q])).map(({ from, to, label, text }) => ({ from, to, label: label ?? text }))] } : it)) : list;
}

const PAIR = /(?:^|[^a-z])([a-z])\s*[-–—−~]\s*([a-z])\s*(?:图|圖|graph|diagram|plot|$)/i; // "v-t 图像"
/** An item given as data in its one form: {item}, {problem}, or null when it is another kind of item. again: it went back once. */
export function dataItem(raw, i = 0, { again = false, said = "" } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const named = KIND[String(raw.type ?? raw.shape ?? raw.kind ?? "").toLowerCase()], key = named ?? ["graph", "track"].find((k) => raw[k] && typeof raw[k] === "object" && (raw.type == null || (raw.type === "text" && raw.text == null))) ?? byFields(raw);
  if (!key) return null;
  // A "track" of [x, y] pairs with names for x and y is a graph: a ride was drawn as a row of its times (macOS, 2026-12-27).
  const pairs = key === "track" && !Array.isArray(raw.stops) && list(raw.points).length > 1 && list(raw.points).every((p) => Array.isArray(p) && num(p[0]) != null && num(p[1]) != null) && AXES.some((k) => raw[k] != null);
  if (pairs) return graph(raw, i, said);
  // Named "v-t 图像" the pairs are that graph too; sent back, the ride came as a row of its times (macOS, 2026-12-27).
  const two = key === "track" && !Array.isArray(raw.stops) && list(raw.points).length > 1 && list(raw.points).every((p) => Array.isArray(p) && num(p[0]) != null && num(p[1]) != null) && PAIR.exec(words(raw.name, raw.title, raw.label));
  if (two) { const { name, title, label, unit, ...rest } = raw; return graph({ ...rest, xname: two[2], yname: two[1], ...(IS_TIME.test(unit ?? "") && /^t$/i.test(two[2]) && { xunit: unit }) }, i); }
  if (key === "graph" && Array.isArray(raw.stops) && !["points", "lines", "series", "curves", "data"].some((k) => raw[k] != null)) return track(raw, i, !again, said); // stops are a track's, whatever it is called
  const inner = raw[key] && typeof raw[key] === "object" && !Array.isArray(raw[key]) ? raw[key] : {};
  return key === "graph" ? graph({ ...raw, ...inner }, i, said) : track({ ...raw, ...inner }, i, !again, said);
}

const pair = (p) => Array.isArray(p) && num(p[0]) != null && num(p[1]) != null;
const LOPSIDED = 2.5; // times one range may be the other for one unit both ways

/**
 * Axes with their line as graph data, when one unit both ways cannot show them (0 to 5 s against 0 to 25 m/s stood 750
 * pixels tall, over the toolbar) or they carry quantities. A graph of a plane figure (circles, polygons) stays as it is.
 */
export function graphFromAxes(items) {
  if (!Array.isArray(items)) return items;
  const a = items.findIndex((it) => it?.type === "axes"), ax = items[a], own = items.map((it, i) => i).filter((i) => i !== a && items[i]?.on === "axes");
  if (a < 0 || items.filter((it) => it?.type === "axes").length > 1 || own.some((i) => !["line", "arrow", "polyline", "point", "text", undefined].includes(items[i].type))) return items;
  const strokes = own.map((i) => items[i]).filter((it) => ["line", "arrow", "polyline"].includes(it.type) && !it.dashed).map((it) => ({ points: (it.type === "polyline" ? list(it.points) : [it.from, it.to]).filter(pair), label: it.label, color: it.color }));
  const all = strokes.flatMap((s) => s.points), wide = (k) => Math.max(...all.map((p) => Math.abs(p[k])), 1e-9), ratio = all.length ? wide(1) / wide(0) : 1;
  // Axes beside working with not one number on them: the graph of "y = 2x - 4" said nothing (macOS, 2026-12-27).
  const bare = strokes.length === 1 && strokes[0].points.length === 2 && ![ax.xticks, ax.yticks].flat().some(Number.isFinite) && !own.some((i) => items[i].type === "point" || /\d/.test(String(items[i].text ?? items[i].label ?? ""))) && items.some((it) => (it?.type ?? "text") === "text" && String(it?.text ?? "").split(/\n|\\n/).filter((l) => l.trim()).length >= 3);
  if (!all.length || !(bare || ratio > LOPSIDED || ratio < 1 / LOPSIDED || /[(（/]/.test(`${ax.xlabel ?? ""}${ax.ylabel ?? ""}`))) return items;
  // Strokes that go on where the last one ended are one line.
  const lines = [];
  for (const s of strokes) { const last = lines.at(-1); if (last && String(last.points.at(-1)) === String(s.points[0])) { last.points.push(...s.points.slice(1)); last.label ??= s.label; } else lines.push({ ...s, points: [...s.points] }); }
  const texts = own.map((i) => items[i]).filter((it) => (it.type ?? "text") === "text"), formula = texts.find((t) => /=/.test(String(t.text ?? "")));
  if (formula && lines.length === 1) lines[0].label ??= formula.text;
  // Names written as texts on the axes, "v (m/s)" at the top and "t (s)" at the right, when the axes have none of their own.
  const named = texts.filter((t) => /^\s*[^\d\s(（/=][^(（/=]{0,8}[(（/].+/.test(String(t.text ?? "")) && Number.isFinite(t.x) && Number.isFinite(t.y)), high = [...named].sort((p, q) => q.y - p.y)[0], far = [...named].sort((p, q) => q.x - p.x)[0];
  const [xname, yname] = named.length === 2 && high !== far ? [ax.xlabel ?? far.text, ax.ylabel ?? high.text] : [ax.xlabel, ax.ylabel];
  const made = dataItem({ type: "graph", xname, yname, lines, marks: own.map((i) => items[i]).filter((it) => it.type === "point"), color: ax.color }).item;
  if (!made) return items;
  return replaced(items, new Set([...own, a]), a, made);
}

/** Items with those of `gone` replaced by one, `made`, where item `a` was; `beside` numbers follow. */
export function replaced(items, gone, a, made) {
  const kept = items.map((it, i) => i).filter((i) => i === a || !gone.has(i));
  return kept.map((i) => (i === a ? made : items[i]?.beside == null ? items[i] : { ...items[i], beside: kept.indexOf(gone.has(items[i].beside) ? a : items[i].beside) }));
}
