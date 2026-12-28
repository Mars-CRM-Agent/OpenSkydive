// A graph's lines drawn from their formulas (formula.js): the planner's points are replaced by the program's, so
// y = sin(x) is never drawn upside down or with a kink under its own label (macOS voice, v0.1.64, 2026-12-28).
import { dataItem } from "./data-items.js";
import { asksFunction, curveOf, formulaOf, parseFormula } from "./formula.js";

const text = (v) => (typeof v === "string" ? v : "");
// A straight line: its two ends say it all, and the graph names where it meets the axes (chart.js crossings).
const straight = (run) => { const [a, b] = [run[0], run.at(-1)], s = Math.abs(b[1] - a[1]) || 1; return run.every(([x, y]) => Math.abs(a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]) - y) <= s * 1e-6); };
/** Is an axis one of measured quantities ("v (m/s)")? A name with a function in brackets, "y(sin x)" or "f(x)", is not. */
export const measured = (a) => !!a?.unit && !/\b(?:sin|cos|tan|ln|lg|log|exp)\b|=|\(\s*x\s*\)/i.test(a.name ?? "");
const DENSE = 20; // points of a curve the planner gave that are kept when they follow the formula

/**
 * Lines of a graph item with each line that has a formula the program can read worked out from it. A graph of
 * quantities with units (v-t, temperature) keeps the planner's points: its values are measured, not a formula of x.
 * o: the planner's graph item; said: what the user asked for, for a name with no formula ("画一个正弦函数").
 */
export function byFormula(lines, o, said = "", units = false) {
  if (units) return lines;
  const out = [];
  for (const l of lines) {
    const own = formulaOf(l.label, ...(lines.length === 1 ? [l.label, o?.title, o?.label, o?.yname, o?.yAxis?.name, said].map(text) : []));
    const c = own && curveOf(l.points, own);
    if (!c?.runs.length) { out.push(l); continue; }
    // The planner's own points stay when they follow the formula and draw it well: a straight line, or a curve dense enough.
    if (c.off <= 0.02 && c.runs.length === 1 && (straight(c.runs[0]) || l.points.length >= DENSE)) { out.push({ ...l, formula: c.formula }); continue; }
    // A label that is the name asked for, not a formula, gets the formula: "y(sin x)" stood beside a sine (2026-12-28).
    const label = parseFormula(l.label) ? l.label : nameOf(own);
    c.runs.forEach((pts, k) => out.push({ ...l, points: pts, label: k ? "" : label, formula: c.formula, ...(c.off > 0.05 && { redrawn: Math.round(c.off * 100) / 100 }) }));
  }
  return out;
}

/** How far a drawn curve is from its formula: screen points mapped back by the graph's scale, the worst miss as a share of the y range. */
export function missOf(formula, pts, back, yRange) {
  const f = parseFormula(formula);
  if (!f || pts.length < 2 || !(yRange > 0)) return 0;
  const step = Math.max(1, Math.floor(pts.length / 12));
  let worst = 0;
  for (let k = 0; k < pts.length; k += step) { const [x, y] = back(pts[k]), v = f(x); if (Number.isFinite(v)) worst = Math.max(worst, Math.abs(v - y) / yRange); }
  return worst;
}

/**
 * A curve sent as a bare polyline in a function's own values, with its formula as the label or in what was asked
 * ("画 y = x³"), is that function's graph: drawn as pixels it was a 9-pixel squiggle under "y = x³", and the run said
 * it was drawn (offline Mars-Live, 2026-12-28). Other items are kept as they are.
 */
export function curveItems(items, said = "", label0 = "") {
  if (!Array.isArray(items) || items.some((it) => it?.type === "axes")) return items;
  if (items.some(isGraph)) return tidyGraph(items, said);
  const bare = items.filter((it) => it && (it.type === "polyline" || (it.type == null && it.shape == null)) && it.on == null && Array.isArray(it.points) && it.points.length >= 5);
  if (bare.length !== 1) return items;
  const it = bare[0], pts = it.points.filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])).map((p) => [+p[0], +p[1]]), label = text(it.label) || text(it.text);
  const own = formulaOf(label, label, text(label0), ...items.filter((x) => x !== it && (x?.type ?? "text") === "text").map((x) => text(x.text)), ...(asksFunction(said) ? [said] : [])), c = own && pts.length >= 5 && curveOf(pts, own);
  if (!c) return items;
  // In its own values the planner's points stay (byFormula redraws them if they are off); places on the screen give way.
  const line = c.off === Infinity ? c.runs[0] : pts;
  const { points, label: _l, text: _t, type: _y, ...rest } = it;
  // Made as tidy-items makes every graph (data-items.js), so it is drawn like one.
  const made = dataItem({ ...rest, type: "graph", xname: "x", yname: "y", lines: [{ points: line, label: parseFormula(label) ? label : nameOf(own) }] }, items.indexOf(it), { said })?.item;
  return made ? tidyGraph(items.map((x) => (x === it ? made : x)), said) : items;
}

// "y = sin x", never "y = y = sin x" for a formula that has its own "y =".
const nameOf = (formula) => (/[=＝]/.test(formula) ? formula : `y = ${formula.replace(/\(x\)$/, " x")}`);
const sameFn = (a, b) => { const f = parseFormula(a), g = parseFormula(b); return !!f && !!g && [0.37, 1.3, 2.1, 4.6].every((x) => { const u = f(x), v = g(x); return Number.isFinite(u) === Number.isFinite(v) && (!Number.isFinite(u) || Math.abs(u - v) <= 1e-9 * (1 + Math.abs(u))); }); };
/**
 * A graph with what came beside it tidied: hand-drawn axes left out, and a free text that is the graph's own formula
 * becomes its label (it stood alone at the far left, or a second time beside the label, macOS, 2026-12-28).
 */
function tidyGraph(items, said) {
  const list = withoutHandAxes(items), gi = list.findIndex(isGraph);
  if (gi < 0) return list;
  const raw = list[gi], g = raw.graph && typeof raw.graph === "object" ? raw.graph : raw, lines = Array.isArray(g.lines) ? g.lines.filter((l) => l && typeof l === "object") : [];
  const labels = [...lines.map((l) => text(l.label)), text(g.label), text(g.formula), text(raw.label)].filter(Boolean);
  const free = list.map((it, i) => [it, i]).filter(([it, i]) => i !== gi && (it?.type ?? "text") === "text" && it.on == null && it.q == null && parseFormula(text(it.text)));
  const drop = new Set();
  for (const [it, i] of free) {
    const own = text(it.text);
    if (labels.some((l) => sameFn(l, own))) drop.add(i);
    // The graph's only free formula, when a function was asked for or the graph's own points follow it ("y 等于告诉 x"
    // was heard for "y = cos x", and the formula stood alone at the far left, macOS, 2026-12-28).
    else if (!labels.length && free.length === 1 && (asksFunction(said) || followed(lines, g, own))) { drop.add(i); labels.push(own); if (lines.length === 1) lines[0].label = own; else g.label = own; }
  }
  return drop.size ? list.filter((_, i) => !drop.has(i)) : list;
}

const pairsOf = (v) => (Array.isArray(v) ? v.filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])).map((p) => [+p[0], +p[1]]) : []);
const followed = (lines, g, formula) => { const p = pairsOf(lines[0]?.points ?? g.points); const c = p.length >= 3 && curveOf(p, formula); return !!c && c.off <= 0.05; };

const isGraph = (it) => it?.type === "graph" || (it?.graph && typeof it.graph === "object" && !Array.isArray(it.graph));
// A stroke given by from and to, or by two points ({type: "line", points: [[438, 532], [754, 532]]}, macOS, 2026-12-28).
const seg = (it) => { if (!it || !["line", "underline", "arrow"].includes(it.type) || it.text || it.label) return null; const p = Array.isArray(it.from) && Array.isArray(it.to) ? [it.from, it.to] : pairsOf(it.points).length === 2 ? pairsOf(it.points) : null; return p && p.map((q) => q.map(Number)); };
/**
 * Axes drawn by hand beside a graph item: two long crossing strokes, sent with the graph the program draws axes for.
 * They ran across the whole screen through the graph (y = cos x, macOS, 2026-12-28).
 */
export function withoutHandAxes(items) {
  const long = (s) => Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) >= 150, flat = (s, k) => Math.abs(s[1][k] - s[0][k]) <= Math.abs(s[1][1 - k] - s[0][1 - k]) * 0.03;
  const hs = items.map((it, i) => [i, seg(it)]).filter(([, s]) => s && long(s) && flat(s, 1)), vs = items.map((it, i) => [i, seg(it)]).filter(([, s]) => s && long(s) && flat(s, 0));
  const t = 30, meet = (h, v) => v[0][0] >= Math.min(h[0][0], h[1][0]) - t && v[0][0] <= Math.max(h[0][0], h[1][0]) + t && h[0][1] >= Math.min(v[0][1], v[1][1]) - t && h[0][1] <= Math.max(v[0][1], v[1][1]) + t;
  const drop = new Set(hs.flatMap(([i, h]) => vs.filter(([, v]) => meet(h, v)).flatMap(([j]) => [i, j])));
  return drop.size ? items.filter((_, i) => !drop.has(i)) : items;
}
