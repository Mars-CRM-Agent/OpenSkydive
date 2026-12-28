// A choice question's answer, however the planner gave it (docs/screen-board.md): a ring round the printed choice, the
// choice's own words ("25 m" where "B. 25 m" is printed), or only the last line of the working. Each becomes the choice's
// letter, which snap-bracket.js writes in the question's brackets. "25 m" stood over the bracket itself, and a ring named
// "B. 25 m" went round half of the choice (macOS, 2026-12-26).
import { mathText } from "./mathtext.js";
import { replaced } from "./data-items.js";
import { bracketSpot, charsOf } from "./snap-bracket.js";

const fin = Number.isFinite, LABEL = /^\s*[(（]?([A-H])(?:[.．、)）]|\s*$)/;
const LETTER = /^\s*(?:(?:解答|答案|答|故?选|選|answer)\s*[是为為:：]*\s*)?[(（]?\s*([A-H])\s*[.．、)）]?\s*$/; // "( C )" and "解答：B." as well
const isText = (it) => (it?.type ?? "text") === "text" && typeof it?.text === "string";
const linesOf = (it) => mathText(String(it?.text ?? "")).replace(/\\n/g, "\n").trim().split(/\n+/);
const same = (v) => mathText(String(v ?? "")).toLowerCase().replace(/[-–—]/g, "−").replace(/[\s,，。;；]/g, "").replace(/^巧(?=[a-z%°²³/]*$)/, "15"); // Windows reads "15 m" as "巧 m"
const working = (items) => items.filter((it) => isText(it) && linesOf(it).length >= 3);

const DRESSED = /^\s*(?:\\+[({]|[$*])*\s*\\*(?:text|textbf|textit|textrm|mathbf|mathrm|boldsymbol|boxed)?\{?\s*([(（]?[A-H][.．、)）]?)\s*\}?(?:\\+[)}]|[$*])*\s*$/;

/** Items with a choice's letter without its markup: "\\textbf{B}" was no letter, and stood over the working instead of in the brackets (Windows, 2026-12-27). */
export const bareAnswers = (items) => (Array.isArray(items) ? items.map((it) => { const no = typeof it?.text === "string" && it.q == null && /^\s*(\d{1,2})\s*[.．、]\s*([A-H][.．、][^\n]{0,20})$/.exec(it.text); if (no) return { ...it, q: no[1], text: no[2] }; const m = typeof it?.text === "string" && /[\\$*{]/.test(it.text) && DRESSED.exec(it.text); return m ? { ...it, text: m[1] } : it; }) : items);

/** An underline of ")" named "25 m" is the answer in the brackets, not a line with a note over them (macOS, 2026-12-27). Raw items. */
export const namedBrackets = (list) => list.map((it) => (typeof it?.text === "string" && /^\s*[()（）]+\s*$/.test(it.text) && typeof it.label === "string" && it.label.trim() ? { type: "text", text: it.label, x: it.x, y: it.y, ...(it.q != null && { q: it.q }), ...(it.color && { color: it.color }) } : it));

/** The printed choices, [{ch, body, x, y, h}]: x, y the middle of the label, body the words after it in one spelling. */
export function choicesOf(lines) {
  return (lines ?? []).filter((l) => l.tokens?.length).flatMap((l) => {
    const cs = charsOf(l), at = cs.map((c, i) => i).filter((i) => /[A-H]/.test(cs[i].ch) && /[.．、]/.test(cs[i + 1]?.ch ?? "") && (!i || cs[i].x - (cs[i - 1].x + cs[i - 1].w) >= cs[i].h * 0.5));
    return at.map((i, n) => ({ ch: cs[i].ch, body: same(cs.slice(i + 2, at[n + 1] ?? cs.length).map((c) => c.ch).join("")), x: cs[i].x + cs[i].w / 2, y: cs[i].y + cs[i].h / 2, h: cs[i].h }));
  });
}

const only = (list) => (list.length === 1 ? list[0] : null);
const holds = (line, body) => { const i = body ? line.lastIndexOf(body) : -1; return i >= 0 && !/[\d.]/.test(/\d/.test(body[0]) ? line[i - 1] ?? "" : "") && !/[\p{L}\d²³]/u.test(/[a-z\d]$/.test(body) ? (line[i + body.length] ?? "").replace(/[\u4e00-\u9fff]/, "") : ""); };

// The choice the working ends with: "故选 B", or "答案是 25 m" when one choice says that.
function concluded(items, choices) {
  for (const it of working(items)) for (const l of linesOf(it).slice(-3).reverse()) {
    const said = /(?:^\s*(?:\d+\s*[.．、]\s*)?选|故选|所以选|应选|正确选项[是为：:]*|答案[是为：:]*|答[：:]|answer(?:\s+is)?[:\s]*)\s*[(（]?([A-H])(?![a-z\d])/i.exec(l);
    if (said) return only(choices.filter((c) => c.ch === said[1]));
    if (/答|故|所以|因此|answer|therefore/i.test(l)) { const c = only(choices.filter((q) => holds(same(l), q.body))); if (c) return c; }
  }
  // "= 40 - 25 = 15 m" or "the ball rises 15 m" (为15m): the working ends with the value one choice says. "C" was ringed over it (macOS, 2026-12-27).
  // Of two texts, one of the steps and one of the result, the last that ends so counts.
  return working(items).map((it) => same(linesOf(it).at(-1))).map((l) => only(choices.filter((q) => /\d/.test(q.body) && ["=", "为", "為", "是"].some((w) => l.endsWith(`${w}${q.body}`))))).findLast(Boolean) ?? null;
}

const LINED = /下划线|下劃線|划线|劃線|underline/i; // the user asked for a line
function underBrackets(it, lines, grid, fromX, fromY) {
  if (it?.type !== "underline" || it.text || it.label || it.on === "axes") return false;
  if (it.dashed) return true; // a blank drawn for the answer, beside a choice (macOS, 2026-12-27)
  const [x, y] = Array.isArray(it.from) && Array.isArray(it.to) ? [(it.from[0] + it.to[0]) / 2, it.from[1]] : [it.x, it.y];
  if (!fin(x) || !fin(y)) return false;
  const px = fromX(x), py = fromY(y), { ob, gb } = bracketSpot(lines, grid, px, py, 90), at = ob ?? gb;
  return !!at && py - at.y > -at.h && py - at.y < at.h * 2;
}

/** Items with each answer to a printed choice as its letter: `choice` is that choice's place in the picture, `was` the item before. */
export function choiceAnswers(items, lines, { fromX, fromY, toX, toY, said = "", grid = null }) {
  const choices = choicesOf(lines);
  if (!choices.length || !Array.isArray(items)) return items;
  const worked = working(items).length > 0;
  // A line of no words under the empty brackets only says where the answer goes, and the letter goes there itself (macOS,
  // 2026-12-27). Working and a figure without a place are "beside" the first mark too: only a short note is about it.
  const idle = worked && !LINED.test(said) ? items.flatMap((it, i) => (!items.some((n) => n?.beside === i && isText(n) && linesOf(n).length < 3) && underBrackets(it, lines, grid, fromX, fromY) ? [i] : [])) : [];
  if (idle.length) items = replaced(items.map((it) => { if (!idle.includes(it?.beside)) return it; const { beside, ...rest } = it; return rest; }), new Set(idle), -1, null);
  if (worked && choices.filter((c) => c.ch === "A").length === 1) items = letterOfValue(items, choices);
  // A ring named "B", its label a note beside it by now, is the choice it goes round: a small "B" stood over the choice (macOS, 2026-12-27).
  items.forEach((n, j) => {
    const ring = isText(n) && n.beside != null && items[n.beside], own = LABEL.exec(String(ring?.text ?? ""))?.[1], ch = /^\s*[(（]?([A-H])[.．、)）]?\s*$/.exec(n?.text ?? "")?.[1];
    if (ring?.type === "circle" && (!ring.text || own === ch) && ch && worked && choices.some((c) => c.ch === ch)) items = replaced(items, new Set([n.beside, j]), n.beside, { ...ring, text: `${ch}.` });
  });
  // One question, one choice ringed, and the working ends with another: the working counts. "A." and "5 m" were ringed over working that ends in "B" (macOS, 2026-12-27).
  const end0 = worked && choices.filter((c) => c.ch === "A").length === 1 ? concluded(items, choices) : null, chosen = (it) => (it?.type === "circle" && it.text ? LABEL.exec(it.text)?.[1] ?? only(choices.filter((c) => c.body === same(it.text)))?.ch : isText(it) && it.beside == null ? LETTER.exec(it.text)?.[1] ?? (it.choice ? null : choices.find((c) => c.body && new RegExp(`^\\s*[(（]?${c.ch}\\s*[.．、)）]`).test(it.text) && same(it.text.replace(LABEL, "")) === c.body)?.ch) : null);
  // A line under "C." for the answer is a ring: the brackets stayed empty (macOS, 2026-12-27).
  if (worked && !LINED.test(said)) items = items.map((it) => (it?.type === "underline" && LETTER.test(String(it.text ?? "")) && choices.filter((c) => c.ch === LETTER.exec(it.text)[1]).length === 1 ? { type: "circle", text: `${LETTER.exec(it.text)[1]}.`, ...(it.color && { color: it.color }) } : it));
  const picked = new Set(items.map(chosen).filter(Boolean));
  // "B" written and "C." ringed over working that ends in B: C went in the brackets (macOS, 2026-12-27).
  const crossing = /划掉|劃掉|排除|错误|錯誤|cross|eliminat|wrong/i.test(said), many = working(items).some((it) => /[A-H]\s*[、,，和及与與]?\s*[A-H](?![A-Za-z])/.test(linesOf(it).slice(-3).join("\n")));
  if (end0 && (picked.size === 1 ? !picked.has(end0.ch) : picked.size === 2 && picked.has(end0.ch) && !crossing && !many)) items = items.map((it) => (chosen(it) ? { ...it, text: it.type === "circle" ? `${end0.ch}.` : end0.ch } : it));
  // A line under a choice, or a box round it, that the working does not end with goes to the one it does (macOS, 2026-12-27).
  const under = (it) => { const p = ["underline", "line"].includes(it?.type) ? it.from : it?.type === "rect" ? [it.x, it.y + (it.h ?? 0) / 2] : it?.type === "circle" && !it.text ? [it.x, it.y] : null; if (!p?.every?.(fin) || it.on === "axes") return null; const x = fromX(p[0]), y = fromY(p[1]); return choices.map((c) => ({ c, dy: Math.abs(y - c.y), dx: x - c.x })).filter((q) => q.dy < q.c.h * 1.6 && q.dx > -q.c.h * 2 && q.dx < q.c.h * 5).sort((a, b) => a.dy - b.dy)[0]?.c; };
  if (end0 && !crossing) items = items.map((it) => { const c = under(it); return c && c.ch !== end0.ch ? { type: "circle", text: `${end0.ch}.`, ...(it.color && { color: it.color }) } : it; });
  const rings = items.map((it, i) => (it?.type === "circle" && chosen(it) ? i : -1)).filter((i) => i >= 0);
  // The letter beside the ring is said twice: snap-bracket.js writes the ring's in the brackets.
  const twice = rings.length && end0 ? items.map((it, i) => (isText(it) && it.q == null && it.beside == null && LETTER.exec(it.text)?.[1] === end0.ch ? i : -1)).filter((i) => i >= 0) : [];
  if (new Set(rings.map((i) => chosen(items[i]))).size === 1 && rings.length + twice.length > 1) items = replaced(items, new Set([...rings.slice(1), ...twice]), rings[0], items[rings[0]]);
  const near = (x, y) => choices.map((c) => ({ c, dx: x - c.x, dy: Math.abs(y - c.y) })).filter((q) => q.dy <= q.c.h && q.dx > -q.c.h && q.dx < q.c.h * 4).sort((a, b) => Math.abs(a.dx) - Math.abs(b.dx))[0]?.c;
  const out = items.map((it) => {
    if (it?.type === "circle" && worked) {
      const m = LABEL.exec(String(it.text ?? "")), c = it.text ? m && choices.find((q) => q.ch === m[1]) && { ch: m[1] } : fin(it.x) && fin(it.y) && near(fromX(it.x), fromY(it.y));
      // Printed once, the choice is where it is printed: a ring for "B." stood in the empty page under "C" (macOS, 2026-12-27).
      const at = c && it.text && toX && choices.filter((q) => q.ch === c.ch);
      return c ? { ...it, text: `${c.ch}.`, ...(at?.length === 1 && { x: toX(at[0].x), y: toY(at[0].y) }) } : it;
    }
    if (!isText(it) || it.on === "axes" || it.beside != null || [...it.text].length > 24 || said.includes(it.text.trim())) return it;
    // The letter alone, at a rough spot: with the page's one question it is that question's answer. It stood over the working.
    const sole = worked && LETTER.exec(it.text)?.[1], own = sole && choices.filter((c) => c.ch === sole);
    if (own?.length === 1 && choices.filter((c) => c.ch === "A").length === 1) return { type: "text", text: sole, choice: { x: own[0].x, y: own[0].y }, was: it };
    // The words of one choice, alone or after its letter, by the question's number or where the question is.
    const body = same(it.text.replace(LABEL, "")), hits = choices.filter((c) => c.body && c.body === body), x = fin(it.x) ? fromX(it.x) : null, y = fin(it.y) ? fromY(it.y) : null;
    const here = (c) => x != null && y != null && Math.abs(y - c.y) <= 220 && x > Math.min(...choices.map((q) => q.x)) - 100 && x < Math.max(...choices.map((q) => q.x)) + 200;
    const c = hits.length > 1 ? hits.filter((q) => here(q) && q.y >= y - q.h).sort((a, b) => a.y - b.y)[0] : hits[0];
    const alone = worked && x == null && y == null && hits.length === 1 && choices.filter((q) => q.ch === "A").length === 1; // "B. 25 m" with no place stood over the working (macOS, 2026-12-27)
    return c && (here(c) || alone || (it.q != null && hits.length === 1)) ? { type: "text", text: c.ch, choice: { x: c.x, y: c.y }, was: it } : it;
  });
  // The same answer given twice, as "B" and as "B. 25 m", is written once.
  const first = out.findIndex((it) => it?.choice), again = new Set(out.map((it, i) => (it?.choice && i !== first && it.text === out[first].text && it.choice.x === out[first].choice.x && it.choice.y === out[first].choice.y ? i : -1)).filter((i) => i >= 0));
  if (again.size) return replaced(out, new Set([...again, first]), first, out[first]);
  const answered = out.some((it) => it?.choice || ((it?.type === "circle" || isText(it)) && /^\s*[(（]?[A-H][.．、)）]?\s*$/.test(String(it?.text ?? ""))));
  const end = !answered && worked && concluded(out, choices);
  return end ? [...out, { type: "text", text: end.ch, choice: { x: end.x, y: end.y } }] : out;
}

/** "答案是 15 m，选 A" where B is 15 m: the value counts, and the letter in the working follows it (macOS, 2026-12-27). */
function letterOfValue(items, choices) {
  return items.map((it) => {
    if (!isText(it) || linesOf(it).length < 3) return it;
    const all = [...it.text.matchAll(/(?:选项?[是为：:]*|答案[是为：:]*|answer(?:\s+is)?[:\s]*)\s*[(（]?\s*([A-H])(?![A-Za-z\d])/gi)], m = all.at(-1), line = m && linesOf(it).findLast((l) => l.includes(mathText(m[0]).trim())), c = line && choices.find((q) => q.ch === m[1]);
    // "So the right choice is A." says no value: the last sum above it does when it is what was asked,
    // "Δh = 40 − 25 = 15 m"; "x₂ = 40 m" is a step on the way (macOS, 2026-12-27).
    const sum = c && !choices.some((q) => holds(same(line), q.body)) ? mathText(it.text).replace(/\s*(?:\n|\\n)\s*(?==)/g, "").split(/\n|\\n/).map(same).findLast((l) => /=[^=]*\d[^=]*$/.test(l)) : null, asked = sum && /[δ∆△]|第[\d一二三四五]+秒[内內]|差|[总總共]|total/.test(sum);
    const other = c && !holds(same(line), c.body) && only(choices.filter((q) => /\d/.test(q.body) && (asked ? sum.endsWith(`=${q.body}`) : holds(same(line), q.body))));
    return other ? { ...it, text: it.text.slice(0, m.index) + m[0].replace(/[A-H](?=[^A-H]*$)/, other.ch) + it.text.slice(m.index + m[0].length) } : it;
  });
}

/**
 * Why working for the page's one choice question goes back, or "": it names no choice, and the brackets would stay empty.
 * General theory with made-up heights stood beside a question that gives 30 m/s (macOS, 2026-12-26).
 */
export function unanswered(items, lines, { said = "" } = {}) {
  const choices = choicesOf(lines), numbers = (lines ?? []).filter((l) => /^\s*[(（]?\d{1,2}\s*[.．、,，](?!\d)/.test((l.tokens ?? []).map((t) => t[0]).join("")));
  if (choices.length < 3 || choices.filter((c) => c.ch === "A").length !== 1 || numbers.length !== 1 || !working(items).length) return "";
  if (/(?:不要|不用|别|別|先不)[^，。]{0,6}(?:答案|选|選)|(?:hint|without the answer|no answer)/i.test(said)) return "";
  if (items.some((it) => it?.choice || /^\s*[(（]?[A-H]{1,4}[.．、)）]?\s*$/.test(String(it?.text ?? "")))) return "";
  return `the page's question is a choice question and your items do not answer it. Work it out with the numbers printed in the question, use its real values in the figure, and add its answer: {type: "text", q: its number, text: the letter}. Call mark_screen again with every item.`;
}
