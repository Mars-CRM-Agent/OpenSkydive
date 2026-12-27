// Maths in on-screen text (mark_screen items, docs/screen-board.md): the planner may write the LaTeX it knows
// (\sqrt{12}, \frac{22\pi}{5}, x^{2}, \angle BAC, \neq, \Rightarrow) or plain ASCII (sqrt(3), x^2, !=, >=, =>);
// the apps draw plain text, so it becomes the Unicode a school paper uses: √12, 22π/5, x², ∠BAC, ≠, ⇒.
// Unknown commands lose their backslash; nothing is dropped silently.

const SYMBOLS = {
  pi: "π", angle: "∠", neq: "≠", ne: "≠", Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", rightarrow: "→", to: "→",
  therefore: "∴", because: "∵", geq: "≥", ge: "≥", leq: "≤", le: "≤", times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓",
  degree: "°", circ: "°", infty: "∞", approx: "≈", triangle: "△", perp: "⊥", parallel: "∥", in: "∈", notin: "∉",
  cup: "∪", cap: "∩", subset: "⊂", subseteq: "⊆", emptyset: "∅", varnothing: "∅", sim: "∽", cong: "≌", equiv: "≡",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", theta: "θ", lambda: "λ", mu: "μ", sigma: "σ", Sigma: "Σ",
  omega: "ω", Omega: "Ω", phi: "φ", varphi: "φ", rho: "ρ", epsilon: "ε", varepsilon: "ε", eta: "η", tau: "τ",
  odot: "⊙", square: "□", ldots: "…", cdots: "⋯", dots: "…", quad: "  ", qquad: "    ", ",": " ", ";": " ", "!": "", " ": " ",
  left: "", right: "", displaystyle: "", text: "", mbox: "", mathrm: "", mathbf: "", operatorname: "", boxed: "", textbf: "", textit: "", textrm: "", mathit: "", boldsymbol: "", bm: "", emph: "",
  lt: "<", gt: ">", "{": "{", "}": "}", "%": "%", "$": "$", "#": "#", "&": "&", "_": "_",
};
const ENTITIES = { sup1: "¹", sup2: "²", sup3: "³", minus: "−", divide: "÷", frac14: "¼", frac34: "¾", Delta: "Δ", pi: "π", middot: "·" };
const PREFIX = new Set(["Delta", "angle", "triangle", "odot", "square", "perp"]);
const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  n: "ⁿ", i: "ⁱ", x: "ˣ", y: "ʸ", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", k: "ᵏ", m: "ᵐ", t: "ᵗ", "°": "°", "∘": "°" };
const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎",
  a: "ₐ", e: "ₑ", o: "ₒ", x: "ₓ", n: "ₙ", m: "ₘ", k: "ₖ", i: "ᵢ", j: "ⱼ", t: "ₜ", l: "ₗ", p: "ₚ", s: "ₛ", h: "ₕ" };

// The brace group at s[i] ("{...}", nesting allowed) or the single character there: [content, next index].
function group(s, i) {
  while (s[i] === " ") i++;
  if (s[i] !== "{") {
    if (s[i] === "\\") { const m = /^\\([A-Za-z]+)/.exec(s.slice(i)); if (m) return [s.slice(i, i + m[0].length), i + m[0].length]; }
    return [s[i] ?? "", i + 1];
  }
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "{") depth++;
    else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}

const compound = (t) => [...t].length > 1 && /[+\-−=×÷·/ ]/.test(t);
const wrap = (t) => (compound(t) ? `(${t})` : t);
// Raised or lowered text in Unicode when every character has a form, else "^(...)" / "_(...)".
function shift(t, table, mark) {
  const chars = [...t];
  if (chars.length && chars.every((c) => table[c])) return chars.map((c) => table[c]).join("");
  // A subscript with no Unicode form (S_侧, v_{max}) reads fine as plain text.
  if (mark === "_") return t;
  return chars.length === 1 ? `${mark}${t}` : `${mark}(${t})`;
}

// The characters of "\\u76f8" codes. Half a character ("\\udf2e" between two words) is left out: the Windows app drew nothing
// of a board that had one, and the run said done (Windows, 2026-12-27).
const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const decoded = (s) => s.replace(/\\+u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16))).replace(HALF, "");

/** A value with "\\u76f8" in its strings read as the characters, at any depth: a name written so was not the same as itself (macOS, 2026-12-27). */
export function signs(v) {
  if (typeof v === "string") return decoded(v);
  if (Array.isArray(v)) return v.map(signs);
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, signs(x)])) : v;
}

/** LaTeX or ASCII maths -> plain Unicode text. */
export function mathText(input) {
  // "\\u00b2" in the JSON is the sign, not the letters u00b2: a whole working stood as such codes (macOS, 2026-12-27).
  let s = decoded(String(input ?? ""))
    .replace(/&#(?:x([0-9a-f]{2,5})|(\d{2,6}));/gi, (_, h, d) => String.fromCodePoint(h ? Number.parseInt(h, 16) : Number(d))).replace(/&(lt|gt|amp|nbsp|times|deg|sup2);/g, (_, n) => ({ lt: "<", gt: ">", amp: "&", nbsp: " ", times: "×", deg: "°", sup2: "²" })[n]) // signs as a web page writes them (macOS, 2026-12-27)
    .replace(/!(?=\{[^{}]+\}\{[^{}]+\})/g, "\\frac").replace(/(^|[\s\u00a0])!(?=[a-zA-Z]\s*=)/gm, "$1Δ") // "&#x21;{1}{2}gt²" and "&#x21;h = 25 m" (macOS, 2026-12-27)
    .replace(/\\\s*Div(?:ine|ide)?\b/g, "÷").replace(/&frac12;/g, "½").replace(/&frac(?=\{)/g, "\\frac").replace(/&(sup[123]|minus|divide|frac14|frac34|Delta|pi|middot);/g, (_, n) => ENTITIES[n]).replace(/(?<=\d)\s*[–—-]times;\s*(?=\d)/g, "×") // "10\\u2013times;5"
    .replace(/\\+(?=_)/g, "").replace(/\\{2,}(?=[ \t])/g, "") // "h\\_3", and LaTeX's own line end inside a line
    .replace(/\$+/g, "").replace(/\\\(|\\\)|\\\[|\\\]/g, "");
  // A command escaped twice ("\\\\frac{1}{4}" in the JSON) is still the command, not a backslash and "frac".
  s = s.replace(/\\{2,}(?=[A-Za-z,;:!])/g, "\\");
  return convert(s)
    .replace(/([\d)])~(?=[A-Za-zΩ°])/g, "$1 ").replace(/([\u4e00-\u9fff)）])\s*\*\s*(?=[\u4e00-\u9fff(（])/g, "$1 × ")
    .replace(/!=/g, "≠").replace(/>=/g, "≥").replace(/<=/g, "≤").replace(/=>/g, "⇒")
    .replace(/\bsqrt\s*\(/g, "√(").replace(/(\d|\))\s*\*\s*(?=[-−]?[\d(π])/g, "$1×").replace(/([\w²³)½¼¾⅓⅔]) \* (?=[-−]?[\d(（])/g, "$1 × ").replace(/^[ \t]*\*(?:[ \t]+|(?=[\u4e00-\u9fff]))/gm, "").replace(/([A-Za-z\d₀-₉⁰¹²³)])\s*(?<!\*)\*(?!\*)\s*(?=[A-Za-z(])/g, "$1·")
    .replace(/[ \t]{2,}/g, " ");
}

function convert(s) {
  let out = "";
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "\\") {
      const m = /^\\([A-Za-z]+|.)/.exec(s.slice(i));
      const name = m ? m[1] : "";
      i += m ? m[0].length : 1;
      if (PREFIX.has(name) && s[i] === " ") i++; // "\\angle BAC" is ∠BAC: a sign written onto the name after it
      if (name === "frac" || name === "dfrac" || name === "tfrac") {
        const [a, j] = group(s, i); const [b, k] = group(s, j); i = k;
        out += `${wrap(convert(a))}/${wrap(convert(b))}`;
      } else if (name === "sqrt") {
        let root = "";
        if (s[i] === "[") { const end = s.indexOf("]", i); root = s.slice(i + 1, end < 0 ? s.length : end); i = end < 0 ? s.length : end + 1; }
        const [a, j] = group(s, i); i = j;
        const inner = convert(a), sign = root === "3" ? "∛" : root === "4" ? "∜" : root ? `${shift(root, SUP, "^")}√` : "√";
        out += sign + ([...inner].length > 1 && !/^\d+(\.\d+)?$/.test(inner) && !/^[A-Za-z]$/.test(inner) ? `(${inner})` : inner);
      } else if (name === "bar") {
        const [a, j] = group(s, i), t = convert(a); i = j;
        out += /^[A-Za-z]$/.test(t) ? `${t}\u0304` : t; // a mean, v̄
      } else if (name === "overline" || name === "overarc" || name === "wideparen" || name === "overset") {
        const [a, j] = group(s, i); i = j;
        out += name === "overline" ? convert(a) : `⌒${convert(a)}`;
      } else if (name in SYMBOLS) {
        if (["text", "mbox", "mathrm", "mathbf", "operatorname", "boxed", "textbf", "textit", "textrm", "mathit", "boldsymbol", "bm", "emph"].includes(name)) { const [a, j] = group(s, i); i = j; out += convert(a); }
        else out += SYMBOLS[name];
      } else if (name[0] === "n") {
        // A line break escaped twice ("\\n" in the JSON) reaches here as "\n1." or "\n   故": still a line break.
        out += `\n${name.slice(1)}`;
      } else if (name[0] === "t" && !/^tanh?$/.test(name)) {
        out += ` ${name.slice(1)}`; // an indent escaped twice: "\tv₁" stood as "tv₁" (macOS, 2026-12-27)
      } else out += name;
    } else if (c === "^" || c === "_") {
      const word = c === "_" && /^[a-z]{3,}(?![a-z])/i.exec(s.slice(i + 1))?.[0]; // "t_total" lowers the whole word
      const [a, j] = word ? [word, i + 1 + word.length] : group(s, i + 1); i = j;
      const t = convert(a);
      out += c === "^" ? (t === "°" || t === "∘" ? "°" : shift(t, SUP, "^")) : shift(t, SUB, "_");
    } else if (c === "{" || c === "}") { i++; }
    else { out += c; i++; }
  }
  return out;
}

/**
 * Maths spans in prose (an answer the result card shows): "$(1, 2)$" and "\(x \neq 1\)" become plain Unicode, the
 * rest of the text is kept. A "$" opens a span only when a non-space follows it, and closes one only when a
 * non-space precedes it and no digit follows (the pandoc rule), so "costs $5 and $10" stays as it is.
 */
export function inlineMath(input) {
  return String(input ?? "")
    .replace(/\\\((.+?)\\\)/gs, (_, m) => mathText(m))
    .replace(/\\\[(.+?)\\\]/gs, (_, m) => mathText(m))
    .replace(/\$\$(\S(?:[^$]*?\S)?)\$\$/g, (_, m) => mathText(m))
    .replace(/\$(\S(?:[^$\n]*?\S)?)\$(?!\d)/g, (_, m) => mathText(m));
}
