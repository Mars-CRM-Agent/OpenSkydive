// Sums a planner wrote that do not hold (docs/screen-board.md): "(20² − 0²) / (2×5) = 200/10 = 20 m" gave a braking distance
// of half its length, and the answer with it (Mars-Live, 2026-12-27). Only plain numbers with their units are worked out;
// a side with a letter in it, or a line that changes units on the way, is left alone.
import { mathText } from "./mathtext.js";

const SUPS = "⁰¹²³⁴⁵⁶⁷⁸⁹", FRACTIONS = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
const UNIT = "km|cm|mm|dm|m|kg|mg|g|min|ms|s|h|kN|N|kJ|J|kW|W|mV|kV|V|mA|A|kΩ|Ω|Pa|kPa|Hz|mL|L|℃|°C|°|千米|厘米|米|小时|小時|分钟|分鐘|秒|元|个|個";
// A unit stands after its number: the h of "h(1)" is a name.
const UNITS = new RegExp(`(?<=[\\d)）²³½¼¾⅓⅔]\\s*)(?:${UNIT})[²³]?(?:\\s*[/·]\\s*(?:${UNIT})[²³]?)*(?![A-Za-z])`, "g");
// The same measure in two sizes on one row ("5 km = 5000 m") is a change of units, not a sum.
const SIZES = [["km", "千米", "m", "米", "cm", "厘米", "mm", "dm"], ["min", "分钟", "分鐘", "s", "秒", "ms", "h", "小时", "小時"], ["kg", "g", "mg"], ["kN", "N"], ["kJ", "J"], ["kW", "W"], ["kV", "V", "mV"], ["A", "mA"], ["kΩ", "Ω"], ["kPa", "Pa"], ["L", "mL"]];
const SAME = { 千米: "km", 米: "m", 厘米: "cm", 分钟: "min", 分鐘: "min", 秒: "s", 小时: "h", 小時: "h" };

/** The value of a side of plain numbers, or null. tight: "1/2(10)" as 1/(2·10). */
function valueOf(side, tight = false) {
  if (/\d\s+\d/.test(side) || /^\s*[-−–]\s/.test(side)) return null; // a mixed number, a row of a list
  const s = side.replace(/\s+/g, "").replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/[（]/g, "(").replace(/[）]/g, ")");
  if (!/\d|[½¼¾⅓⅔]/.test(s) || /[^\d.+\-*/()½¼¾⅓⅔⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(s)) return null;
  let i = 0;
  const power = (v) => { let p = ""; while (i < s.length && SUPS.includes(s[i])) p += SUPS.indexOf(s[i++]); return p ? v ** Number(p) : v; };
  const atom = () => {
    if (s[i] === "-") { i++; return -atom(); }
    if (s[i] === "+") { i++; return atom(); }
    if (s[i] === "(") { i++; const v = sum(); if (s[i++] !== ")") throw 0; return power(v); }
    if (FRACTIONS[s[i]]) return FRACTIONS[s[i++]];
    const m = /^\d+(?:\.\d+)?/.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return power(Number(m[0]));
  };
  const joined = () => i < s.length && (s[i] === "(" || FRACTIONS[s[i]] || (/\d/.test(s[i]) && /[)½¼¾⅓⅔]/.test(s[i - 1])));
  const group = () => { let v = atom(); while (tight && joined()) v *= atom(); return v; };
  const product = () => { let v = group(); for (;;) { if (s[i] === "*") { i++; v *= group(); } else if (s[i] === "/") { i++; v /= group(); } else if (joined()) v *= atom(); else return v; } };
  function sum() { let v = product(); while (s[i] === "+" || s[i] === "-") v = s[i++] === "+" ? v + product() : v - product(); return v; }
  try { const v = sum(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

const rounds = (a, b, q) => { const d = /\.(\d+)$/.exec(q)?.[1].length ?? 0; return /^[-−]?[\d.]+$/.test(q) && d > 0 && Math.abs(a - b) <= 0.51 * 10 ** -d; };
const close = (a, b, about) => Math.abs(a - b) <= Math.max((about ? 0.08 : 0.021) * Math.max(Math.abs(a), Math.abs(b)), 1e-9);
const mixed = (l) => { const u = new Set((l.match(UNITS) ?? []).flatMap((q) => q.split(/[/·²³\s]+/)).filter(Boolean).map((q) => SAME[q] ?? q)); return SIZES.some((f) => f.filter((q) => u.has(q)).length > 1); };

/** The first sum in a working that does not hold, as {left, right, a, b}, or null. */
export function wrongSum(text) {
  // A row that starts or ends with a sign goes on with its neighbour.
  const rows = mathText(String(text ?? "")).replace(/\\n/g, "\n").replace(/\n\s*(?=[=≈/×÷])/g, " ").replace(/([=≈+×÷/])[ \t]*\n/g, "$1 ").replace(/(\d),(?=\d{3}(?!\d))/g, "$1").split(/\n|[，。；,;]|(?<!\d\s*)[：:]|[：:](?!\s*\d)/);
  for (const row of rows) {
    if (!/[=≈]/.test(row) || mixed(row) || /[%<>≤≥≠|√^]|\d\s*[：:]\s*\d/.test(row)) continue;
    const about = row.includes("≈"), sides = row.replace(/^\s*(?:[(（]?\d{1,2}\s*[)）]|\d{1,2}\s*[.、](?!\d))\s*/, "").split(/[=≈]/).map((q) => q.replace(UNITS, "").replace(/[\s.]+$/, "").trim()), known = sides.map((q) => ({ q, v: [valueOf(q), valueOf(q, true)].filter((v) => v != null) }));
    for (let i = 1; i < known.length; i++) {
      const [p, q] = [known[i - 1], known[i]];
      if (p.v.length && q.v.length && !p.v.some((a) => q.v.some((b) => close(a, b, about) || rounds(a, b, q.q)))) return { left: p.q, right: q.q, a: p.v[0], b: q.v[0] };
    }
  }
  return null;
}

/** Why working with a sum that does not hold goes back, or "". */
export function wrongSums(items) {
  if (!Array.isArray(items)) return "";
  const r1 = (v) => Math.round(v * 1000) / 1000;
  for (const it of items) {
    const w = (it?.type ?? "text") === "text" && typeof it?.text === "string" ? wrongSum(it.text) : null;
    if (w) return `"${w.left} = ${w.right}" in your working does not hold: the left side is ${r1(w.a)}, the right side ${r1(w.b)}. Work it out again, put right every value and answer that follows from it, and call mark_screen again with every item. A sum quoted from the page as somebody's mistake stays as it is.`;
  }
  return "";
}
