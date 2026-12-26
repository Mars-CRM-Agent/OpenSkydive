// What the axes of a graph and the places of a track are called and measured in when the planner left it out: from its own
// titles, the page's print and the user's words (docs/screen-board.md).
import { axis } from "./data-items.js";
import { mathText } from "./mathtext.js";

// "v-t 图像", "速度-时间图像", "s–t graph": the upright axis first, then the level one.
const QUANTITY = "[A-Za-z]|速度|加速度|位移|路程|距离|距離|高度|时间|時間|温度|溫度|电压|電壓|电流|電流|压强|壓強|体积|體積|质量|質量|拉力|弹力|彈力", AXIS_PAIR = new RegExp(`(?<![A-Za-z])(${QUANTITY})\\s*[-–—−ー一－]\\s*(${QUANTITY})(?![A-Za-z])\\s*(?=图|圖|graph|curve|chart|plot|diagram|关系|關係|曲线|曲線|$)`, "i"), BY_UNIT = { s: "t", "m/s": "v", "m/s²": "a", "m/s^2": "a" };

// "时间/min, 温度/℃", "温度(℃) vs 时间(min)": both axes with their units in one line; "水温随时间变化的图像": what changes with what.
const WITH_UNIT = "([^\\d\\s(（/=,，、]{1,8})\\s*[(（/]\\s*([a-zA-Z℃°Ω²³%/]{1,6})\\s*[)）]?", BOTH = new RegExp(`^\\s*${WITH_UNIT}\\s*(?:vs\\.?|and|[,，、;；和与與\\-–—])\\s*${WITH_UNIT}(?:\\s*(?:图|圖|graph).*)?\\s*$`, "i");
const OVER = new RegExp(`((?:[水气氣体體液室]温|${QUANTITY}))\\s*(?:[(（]?[a-zA-Z][)）]?)?\\s*[随隨]\\s*(?:着|著)?\\s*(${QUANTITY})`, "i"), A_TIME = /^(?:s|min|h)$/;
/** The axes as a title or a sentence names them: {x: {name, unit}, y}, or null. */
function bothOf(texts) {
  for (const t of texts) {
    const m = BOTH.exec(mathText(String(t ?? ""))), [p, q] = m ? [{ name: m[1], unit: m[2] }, { name: m[3], unit: m[4] }] : [];
    if (m) return A_TIME.test(p.unit) || (!A_TIME.test(q.unit) && /[,，、;；]/.test(m[0])) ? { x: p, y: q } : { x: q, y: p };
  }
  const m = texts.map((t) => OVER.exec(mathText(String(t ?? "")))).find(Boolean);
  return m ? { x: { name: m[2] }, y: { name: m[1] } } : null;
}

const UNIT_AFTER = /(?<![\d.a-z])(\d+(?:\.\d+)?)\s*((?:km|cm|mm|m|kg|g)(?:\/(?:s|h|min)[²2]?)?|min|s|h|N|V|A|℃|°C)(?![a-z\d²^]|\/[a-z])/gi;
const FITS = { v: /^(?:km|m|cm)\/(?:s|h|min)$/, t: /^(?:s|min|h)$/, s: /^(?:km|m|cm)$/, x: /^(?:km|m|cm)$/, h: /^(?:km|m|cm)$/, 速度: /^(?:km|m|cm)\/(?:s|h|min)$/, 时间: /^(?:s|min|h)$/, 時間: /^(?:s|min|h)$/, 路程: /^(?:km|m|cm)$/, 位移: /^(?:km|m|cm)$/ };
function measured(a, g, i, said) {
  if (a.unit) return a;
  const unit = printedUnit(g.lines.flatMap((l) => l.points.map((p) => p[i])), said, (i ? g.xAxis : g.yAxis).text, a.bare ? null : FITS[a.name]);
  return unit ? axis(a.name, unit, a) : a;
}
function printedUnit(values, said, other = "", fits = null) {
  const own = new Set(values.filter((v) => v)), units = new Map();
  for (const [, v, u] of said.flatMap((t) => [...t.matchAll(UNIT_AFTER)])) if (own.has(Number(v)) && (!fits || fits.test(u)) && !new RegExp(`(?:[(（ ]|^[^(（/]*/)${u.replace("^", "\\^")}[)）]?$`).test(other) /* not the "s" of "v (m/s)" */) units.set(u, (units.get(u) ?? new Set()).add(v));
  const all = [...units.keys()].filter((u) => units.get(u).size === own.size), [unit, more] = all.length === 1 ? all : units.keys();
  return more ? "" : unit;
}
// A track without a unit: the one two or more of its stops are printed with, when none is printed with another (macOS, "20 (2s)", 2026-12-27).
function trackUnit(t, said) {
  if (t.unit) return t;
  const found = [...new Set(t.stops.map((q) => q.at))].map((v) => printedUnit([v], said)).filter(Boolean);
  if (found.length < 2 || new Set(found).size > 1) return t;
  const { bare, ...rest } = t;
  return { ...rest, unit: found[0] };
}

/**
 * Graphs whose axes the planner left without a name: from the graph's own title or its line's, the page's print and the user's
 * words, else from the unit. A speed graph stood with "y (m/s)" and "x (s)" (macOS, 2026-12-27). texts: print and words, nearest first.
 * An axis without a unit takes the one its own values are printed with, "20 m/s" and "0.5 s", when they agree on one.
 */
export function axisNames(items, texts = []) {
  if (!Array.isArray(items)) return items;
  const said = [...texts, ...items.filter((it) => (it?.type ?? "text") === "text").map((it) => it?.text)].map((t) => mathText(String(t ?? "")).replace(/°\s*C(?![a-z])/g, "℃"));
  return items.map((g0) => {
    if (g0?.type === "track") return trackUnit(g0, said);
    if (g0?.type !== "graph") return g0;
    // A name written as a text of its own, "时间 t/min", is the axis with that unit; the pair of the title; the unit's usual letter.
    const own = (a) => a.of && items.filter((it) => (it?.type ?? "text") === "text").map((it) => mathText(String(it.text ?? "")).trim()).find((t) => [...t].length <= 12 && !/[\d=\n]/.test(t) && new RegExp(`^[^(（/]+[(（/]\\s*${a.of.replace(/[/^]/g, "\\$&")}\\s*[)）]?$`).test(t));
    const pair = [g0.title, ...g0.lines.map((l) => l.label), ...texts].map((t) => AXIS_PAIR.exec(mathText(String(t ?? "")).replace(/\$/g, "").trim())).find(Boolean), usual = (n) => (/^[A-Z]$/.test(n ?? "") && FITS[n.toLowerCase()] ? n.toLowerCase() : n); // print read as "V一t"
    const both = bothOf([g0.title, ...g0.lines.map((l) => l.label), ...texts]);
    const named = (a, i) => { if (!a.bare) return a; const t = own(a), q = both?.[i === 1 ? "y" : "x"]; if (!t && q && !pair) return axis(q.name, q.unit ?? a.of ?? ""); const name = usual(pair?.[i]) ?? BY_UNIT[a.of]; return t ? axis(t, "") : name ? axis(name, a.of) : a; };
    const g = { ...g0, xAxis: named(g0.xAxis, 2), yAxis: named(g0.yAxis, 1) }, h = { ...g, xAxis: measured(g.xAxis, g, 0, said), yAxis: measured(g.yAxis, g, 1, said) };
    return { ...h, xAxis: named(h.xAxis, 2), yAxis: named(h.yAxis, 1) };
  });
}
