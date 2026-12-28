// A graph's lines drawn from their formulas (formula.js): the planner's points are replaced by the program's, so
// y = sin(x) is never drawn upside down or with a kink under its own label (macOS voice, v0.1.64, 2026-12-28).
import { curveOf, formulaOf, parseFormula } from "./formula.js";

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
    const label = parseFormula(l.label) ? l.label : `y = ${own.replace(/\(x\)$/, " x")}`;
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
export function curveItems(items, said = "") {
  if (!Array.isArray(items) || items.some((it) => it?.type === "axes" || it?.type === "graph")) return items;
  const bare = items.filter((it) => it && (it.type === "polyline" || (it.type == null && it.shape == null)) && it.on == null && Array.isArray(it.points) && it.points.length >= 5);
  if (bare.length !== 1) return items;
  const it = bare[0], pts = it.points.filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])).map((p) => [+p[0], +p[1]]), label = text(it.label) || text(it.text);
  const own = formulaOf(label, label, said), c = own && pts.length >= 5 && curveOf(pts, own);
  if (!c || c.off > 0.05) return items;
  const { points, label: _l, text: _t, type: _y, ...rest } = it;
  return items.map((x) => (x === it ? { ...rest, type: "graph", xname: "x", yname: "y", lines: [{ points: pts, label: parseFormula(label) ? label : `y = ${own.replace(/\(x\)$/, " x")}` }] } : x));
}
