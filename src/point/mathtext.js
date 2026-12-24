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
  left: "", right: "", displaystyle: "", text: "", mathrm: "", mathbf: "", operatorname: "", boxed: "",
  lt: "<", gt: ">", "{": "{", "}": "}", "%": "%", "$": "$", "#": "#", "&": "&", "_": "_",
};
const PREFIX = new Set(["angle", "triangle", "odot", "square", "perp"]);
const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  n: "ⁿ", i: "ⁱ", x: "ˣ", y: "ʸ", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", k: "ᵏ", m: "ᵐ", t: "ᵗ", "°": "°", "∘": "°" };
const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎",
  a: "ₐ", e: "ₑ", o: "ₒ", x: "ₓ", n: "ₙ", m: "ₘ", k: "ₖ", i: "ᵢ", j: "ⱼ", t: "ₜ" };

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

/**
 * LaTeX or ASCII maths -> plain Unicode text. With stack, an outermost \frac{a}{b} comes back marked
 * (FRAC_OPEN a FRAC_MID b FRAC_CLOSE) for the board to draw stacked (textbox.js); without, it is a/b.
 */
export const FRAC_OPEN = "\uE000", FRAC_MID = "\uE001", FRAC_CLOSE = "\uE002";
export function mathText(input, { stack = false } = {}) {
  let s = String(input ?? "").replace(/\$+/g, "").replace(/\\\(|\\\)|\\\[|\\\]/g, "");
  // A command escaped twice ("\\\\frac{1}{4}" in the JSON) is still the command, not a backslash and "frac".
  s = s.replace(/\\{2,}(?=[A-Za-z])/g, "\\");
  return convert(s, stack)
    .replace(/!=/g, "≠").replace(/>=/g, "≥").replace(/<=/g, "≤").replace(/=>/g, "⇒")
    .replace(/\bsqrt\s*\(/g, "√(").replace(/(\d|\))\s*\*\s*(?=[\d(π])/g, "$1×")
    .replace(/[ \t]{2,}/g, " ");
}

function convert(s, stack = false) {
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
        out += stack ? FRAC_OPEN + convert(a) + FRAC_MID + convert(b) + FRAC_CLOSE : `${wrap(convert(a))}/${wrap(convert(b))}`;
      } else if (name === "sqrt") {
        let root = "";
        if (s[i] === "[") { const end = s.indexOf("]", i); root = s.slice(i + 1, end < 0 ? s.length : end); i = end < 0 ? s.length : end + 1; }
        const [a, j] = group(s, i); i = j;
        const inner = convert(a), sign = root === "3" ? "∛" : root === "4" ? "∜" : root ? `${shift(root, SUP, "^")}√` : "√";
        out += sign + ([...inner].length > 1 && !/^\d+(\.\d+)?$/.test(inner) && !/^[A-Za-z]$/.test(inner) ? `(${inner})` : inner);
      } else if (name === "overline" || name === "overarc" || name === "wideparen" || name === "overset") {
        const [a, j] = group(s, i); i = j;
        out += name === "overline" ? convert(a) : `⌒${convert(a)}`;
      } else if (name in SYMBOLS) {
        if (["text", "mathrm", "mathbf", "operatorname", "boxed"].includes(name)) { const [a, j] = group(s, i); i = j; out += convert(a); }
        else out += SYMBOLS[name];
      } else if (name[0] === "n") {
        // A line break escaped twice ("\\n" in the JSON) reaches here as "\n1." or "\n   故": still a line break.
        out += `\n${name.slice(1)}`;
      } else out += name;
    } else if (c === "^" || c === "_") {
      const [a, j] = group(s, i + 1); i = j;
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
export { wrap as wrapPart };
export function inlineMath(input) {
  return String(input ?? "")
    .replace(/\\\((.+?)\\\)/gs, (_, m) => mathText(m))
    .replace(/\\\[(.+?)\\\]/gs, (_, m) => mathText(m))
    .replace(/\$\$(\S(?:[^$]*?\S)?)\$\$/g, (_, m) => mathText(m))
    .replace(/\$(\S(?:[^$\n]*?\S)?)\$(?!\d)/g, (_, m) => mathText(m));
}
