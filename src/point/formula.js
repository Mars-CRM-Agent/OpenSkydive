// A function graph's curve from its formula. A planner works its curve points out by itself, and for a sine or a
// cosine it often got them wrong: upside down, shifted, or with a kink, under the label y = sin(x), and the run said
// it was drawn (macOS voice, v0.1.64, 2026-12-28: 4 of 5 sines wrong). When the label (or the name asked for, "正弦函数")
// is a formula of x the program can read, the program works the points out itself over the planner's own x range.
// No eval: a small parser for + − × ÷ ^, implicit products (2x, 2 sin x), π, e, and sin cos tan ln lg log log_b exp
// sqrt abs, in plain text or LaTeX (\sin, \frac{a}{b}, \sqrt{x}, x^{3}, x³, |x|).

const FNS = { sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, lg: Math.log10, exp: Math.exp, sqrt: Math.sqrt, abs: Math.abs, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan };
const SUP = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-" };
const SUB = { "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9" };

// Plain text from LaTeX and Unicode: "y = \frac{1}{2}\sin(x)" → "(1)/(2)sin(x)".
function plain(text) {
  let s = String(text ?? "").replace(/\\(?:left|right)\b/g, "").replace(/\\[,;!: ]/g, " ").replace(/\\cdot|\\times|·|×/g, "*").replace(/÷/g, "/").replace(/[−–—]/g, "-");
  for (let k = 0; k < 4; k++) s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "(($1)/($2))").replace(/\\sqrt\s*\{([^{}]*)\}/g, "sqrt($1)");
  s = s.replace(/\\(arcsin|arccos|arctan|pi|sin|cos|tan|ln|lg|log|exp)(?![a-z])/g, "$1").replace(/π/g, "pi").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (m) => `^(${[...m].map((c) => SUP[c]).join("")})`).replace(/[₀₁₂₃₄₅₆₇₈₉]+/g, (m) => `_${[...m].map((c) => SUB[c]).join("")}`);
  return s.replace(/[{]/g, "(").replace(/[}]/g, ")").replace(/\s+/g, " ").trim();
}

// The right side of "y = …" or "f(x) = …", or the whole when it has no "=".
function rightSide(text) {
  const s = plain(text), parts = s.split(/=|＝/);
  if (parts.length > 2) return null;
  if (parts.length === 2 && !/^\s*(?:y|f\s*\(\s*x\s*\)|[a-z]\s*\(\s*x\s*\))\s*$/i.test(parts[0])) return null;
  return parts.at(-1).trim();
}

function tokens(s) {
  const out = [], re = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|(log_\(?\s*(?:\d+(?:\.\d+)?|e)\s*\)?|arcsin|arccos|arctan|sqrt|sin|cos|tan|ln|lg|log|exp|abs|pi|x|e)|([-+*/^()|]))/y;
  let m, at = 0;
  while (at < s.length) {
    re.lastIndex = at; m = re.exec(s);
    if (!m) return s.slice(at).trim() ? null : out;
    out.push(m[1] ? { n: +m[1] } : m[2] ? { w: m[2].replace(/\s+/g, "") } : { o: m[3] });
    at = re.lastIndex;
  }
  return out;
}

/** A function of x from a formula, or null when it is not one the program can read. */
export function parseFormula(text) {
  const src = rightSide(text);
  if (!src || !/x/.test(src)) return null;
  const t = tokens(src);
  if (!t?.length) return null;
  let i = 0, bars = 0;
  const peek = () => t[i], take = () => t[i++];
  const starts = (k) => k && (k.n != null || k.w || k.o === "(" || (k.o === "|" && bars === 0));
  function sum() { let f = product(); while (peek()?.o === "+" || peek()?.o === "-") { const op = take().o, a = f, b = product(); if (!b) return null; f = op === "+" ? (x) => a(x) + b(x) : (x) => a(x) - b(x); } return f; }
  function product() {
    let f = unary(); if (!f) return null;
    for (;;) {
      const k = peek();
      if (k?.o === "*" || k?.o === "/") { take(); const a = f, b = unary(); if (!b) return null; f = k.o === "*" ? (x) => a(x) * b(x) : (x) => a(x) / b(x); }
      else if (starts(k)) { const a = f, b = power(); if (!b) return null; f = (x) => a(x) * b(x); } // 2x, 2 sin x, x(x+1)
      else return f;
    }
  }
  function unary() { if (peek()?.o === "-") { take(); const f = unary(); return f && ((x) => -f(x)); } if (peek()?.o === "+") { take(); return unary(); } return power(); }
  function power() { const b = atom(); if (!b) return null; if (peek()?.o === "^") { take(); const e = unary(); if (!e) return null; return (x) => b(x) ** e(x); } return b; }
  function atom() {
    const k = take();
    if (!k) return null;
    if (k.n != null) { const v = k.n; return () => v; }
    if (k.o === "(") { const f = sum(); return take()?.o === ")" ? f : null; }
    if (k.o === "|") { bars++; const f = sum(); bars--; return take()?.o === "|" && f ? (x) => Math.abs(f(x)) : null; }
    if (k.w === "x") return (x) => x;
    if (k.w === "pi") return () => Math.PI;
    if (k.w === "e") return () => Math.E;
    const base = /^log_\(?e\)?$/.test(k.w) ? Math.E : /^log_/.test(k.w) ? +k.w.replace(/[^\d.]/g, "") : null;
    const fn = base ? (v) => Math.log(v) / Math.log(base) : k.w === "log" ? Math.log : FNS[k.w];
    if (!fn) return null;
    // sin^2 x: the power after the name is the function's.
    let p = null; if (peek()?.o === "^") { take(); p = atom(); if (!p) return null; }
    const a = peek()?.o === "(" ? atom() : power(); if (!a) return null;
    return p ? (x) => fn(a(x)) ** p(x) : (x) => fn(a(x));
  }
  const f = sum();
  return f && i === t.length ? f : null;
}

// Names asked for without a formula: 正弦函数 is y = sin x.
const NAMED = [[/正弦|正弦函數|\bsine\b/i, "sin(x)"], [/余弦|餘弦|\bcosine\b/i, "cos(x)"], [/正切|\btangent\b/i, "tan(x)"]];

/** The formula a graph line stands for: its label, else the graph's own words or the name asked for. */
export function formulaOf(label, ...more) {
  if (label && parseFormula(label)) return label;
  for (const t of more) {
    const asked = /\by\s*[=＝]\s*[^，。,;；！？!?\n]+/i.exec(String(t ?? ""))?.[0].replace(/[的图像圖像曲线曲線]+$/, "");
    if (asked && parseFormula(asked)) return asked.trim();
    for (const [re, f] of NAMED) if (re.test(String(t ?? ""))) return f;
  }
  return null;
}

const SAMPLES = 160;
const q = (v, f) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * f))]; };
/** Where a function is usually drawn, for points that were screen places, not its values. */
export function domainOf(formula) {
  const s = plain(formula);
  if (/log|ln|lg/.test(s)) return [0.1, 10];
  if (/sqrt/.test(s)) return [0, 9];
  if (/sin|cos|tan/.test(s)) return [-2 * Math.PI, 2 * Math.PI];
  return [-3, 3];
}
/** Are the planner's points the function's own values, not places on the screen? A graph of y = cos x came with points
 * at x 438-707, y 719-881, and drawn from the formula over that range it was a zigzag of 43 periods (macOS, 2026-12-28). */
export function ownValues(points, f) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), fy = xs.map(f).filter(Number.isFinite);
  if (Math.max(...xs.map(Math.abs)) > 100 || fy.length < 2) return false;
  const sf = q(fy, 0.95) - q(fy, 0.05) || 1, sp = q(ys, 0.95) - q(ys, 0.05);
  return sp <= 20 * sf + 1 && Math.abs(q(ys, 0.5) - q(fy, 0.5)) <= 10 * (sf + 1);
}
/** Does the request ask for a function's graph ("画一个对数函数", "画 y = x³")? */
// Spoken, a formula comes in words: "画一个 y 等于 x 平方的图像" was not one, and a curve of screen places stood upside
// down while the run said done (macOS voice, 2026-12-29).
const NAMES_FUNCTION = /函数|函數|\bfunction\b|\by\s*(?:[=＝]|等于|等於)|[正余餘]弦|正切|对数曲线|對數曲線|指数曲线|指數曲線|\bx\s*(?:的\s*)?(?:平方|立方|[²³]|\^\s*\d)|\b(?:sin|cos|tan|ln|lg|log)\s*\(?\s*x\b/i;
export const asksFunction = (said) => NAMES_FUNCTION.test(String(said ?? ""));
const bare = (t) => /^\s*(?:y\s*=\s*)?\\?log\s*\(?\s*x\s*\)?\s*$/i.test(plain(t)); // log x: ln or lg, as the planner meant

/**
 * A line's points worked out from its formula over the planner's x range, or null when it has none the program can
 * read. Breaks where the function has no value or jumps off (tan at π/2) become separate runs.
 * Points that are screen places (ownValues) give way to the function's usual range (domainOf), and off is Infinity.
 * Returns {runs, off, formula}: formula is the one used (log x read as lg when the planner meant lg); off is how far the planner's own points were from the formula, as a share of its range.
 */
export function curveOf(points, formula) {
  let f = parseFormula(formula);
  if (!f || points.length < 2) return null;
  let used = formula;
  if (bare(formula)) { const err = (g) => Math.max(...points.map(([x, y]) => Math.abs(g(x) - y))); if (err(Math.log10) < err(Math.log)) [f, used] = [Math.log10, "lg(x)"]; }
  const own = ownValues(points, f), xs = points.map((p) => p[0]), [lo, hi] = own ? [Math.min(...xs), Math.max(...xs)] : domainOf(used);
  if (!(hi > lo)) return null;
  const pts = Array.from({ length: SAMPLES + 1 }, (_, k) => { const x = lo + ((hi - lo) * k) / SAMPLES; return [Math.round(x * 1e6) / 1e6, f(x)]; });
  const ok = pts.filter((p) => Number.isFinite(p[1]));
  if (ok.length < SAMPLES / 2) return null;
  const ys = ok.map((p) => p[1]).sort((a, b) => a - b), span = (ys[Math.floor(ys.length * 0.95)] - ys[Math.floor(ys.length * 0.05)]) || 1;
  const runs = [[]];
  for (const p of pts) {
    const run = runs.at(-1), last = run.at(-1);
    if (!Number.isFinite(p[1]) || (last && Math.abs(p[1] - last[1]) > span * 2)) { if (run.length) runs.push([]); if (!Number.isFinite(p[1])) continue; }
    runs.at(-1).push([p[0], Math.round(p[1] * 1e6) / 1e6]);
  }
  const off = own ? Math.max(...points.map(([x, y]) => (Number.isFinite(f(x)) ? Math.abs(f(x) - y) : 0))) / span : Infinity;
  // A run far past the rest (tan near its asymptote) is cut to the range the rest keeps.
  const lim = span * 3, mid = (ys[0] + ys.at(-1)) / 2;
  return { runs: runs.map((r) => r.filter((p) => Math.abs(p[1] - mid) <= lim)).filter((r) => r.length > 1), off, formula: used };
}
