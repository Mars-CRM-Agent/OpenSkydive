// A choice question's answer, however the planner gave it (docs/screen-board.md): a ring round the printed choice, the
// choice's own words ("25 m" where "B. 25 m" is printed), or only the last line of the working. Each becomes the choice's
// letter, which snap-bracket.js writes in the question's brackets. "25 m" stood over the bracket itself, and a ring named
// "B. 25 m" went round half of the choice (macOS, 2026-12-26).
import { mathText } from "./mathtext.js";
import { replaced } from "./data-items.js";
import { charsOf } from "./snap-bracket.js";

const fin = Number.isFinite, LABEL = /^\s*[(（]?([A-H])(?:[.．、)）]|\s*$)/;
const isText = (it) => (it?.type ?? "text") === "text" && typeof it?.text === "string";
const linesOf = (it) => mathText(String(it?.text ?? "")).replace(/\\n/g, "\n").trim().split(/\n+/);
const same = (v) => mathText(String(v ?? "")).toLowerCase().replace(/[-–—]/g, "−").replace(/[\s,，。;；]/g, "").replace(/^巧(?=[a-z%°²³/]*$)/, "15"); // Windows reads "15 m" as "巧 m"
const working = (items) => items.filter((it) => isText(it) && linesOf(it).length >= 3);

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
    const said = /(?:故选|所以选|应选|正确选项[是为：:]*|答案[是为：:]*|答[：:]|answer(?:\s+is)?[:\s]*)\s*[(（]?([A-H])(?![a-z\d])/i.exec(l);
    if (said) return only(choices.filter((c) => c.ch === said[1]));
    if (/答|故|所以|因此|answer|therefore/i.test(l)) { const c = only(choices.filter((q) => holds(same(l), q.body))); if (c) return c; }
  }
  // "= 40 - 25 = 15 m": the working ends with the value one choice says.
  const last = working(items).map((it) => same(linesOf(it).at(-1))).find((l) => l.includes("="));
  return last ? only(choices.filter((q) => /\d/.test(q.body) && last.endsWith(`=${q.body}`))) : null;
}

/** Items with each answer to a printed choice as its letter: `choice` is that choice's place in the picture, `was` the item before. */
export function choiceAnswers(items, lines, { fromX, fromY, said = "" }) {
  const choices = choicesOf(lines);
  if (!choices.length || !Array.isArray(items)) return items;
  const worked = working(items).length > 0;
  // A ring named "B", its label a note beside it by now, is the choice it goes round: a small "B" stood over the choice (macOS, 2026-12-27).
  items.forEach((n, j) => {
    const ring = isText(n) && n.beside != null && items[n.beside], ch = /^\s*[(（]?([A-H])[.．、)）]?\s*$/.exec(n?.text ?? "")?.[1];
    if (ring?.type === "circle" && !ring.text && ch && worked && choices.some((c) => c.ch === ch)) items = replaced(items, new Set([n.beside, j]), n.beside, { ...ring, text: `${ch}.` });
  });
  const near = (x, y) => choices.map((c) => ({ c, dx: x - c.x, dy: Math.abs(y - c.y) })).filter((q) => q.dy <= q.c.h && q.dx > -q.c.h && q.dx < q.c.h * 4).sort((a, b) => Math.abs(a.dx) - Math.abs(b.dx))[0]?.c;
  const out = items.map((it) => {
    if (it?.type === "circle" && worked) {
      const m = LABEL.exec(String(it.text ?? "")), c = it.text ? m && choices.find((q) => q.ch === m[1]) && { ch: m[1] } : fin(it.x) && fin(it.y) && near(fromX(it.x), fromY(it.y));
      return c ? { ...it, text: `${c.ch}.` } : it;
    }
    if (!isText(it) || it.on === "axes" || it.beside != null || [...it.text].length > 24 || said.includes(it.text.trim())) return it;
    // The letter alone, at a rough spot: with the page's one question it is that question's answer. It stood over the working.
    const sole = worked && it.q == null && /^\s*[(（]?([A-H])[.．、)）]?\s*$/.exec(it.text)?.[1], own = sole && choices.filter((c) => c.ch === sole);
    if (own?.length === 1 && choices.filter((c) => c.ch === "A").length === 1) return { type: "text", text: sole, choice: { x: own[0].x, y: own[0].y }, was: it };
    // The words of one choice, alone or after its letter, by the question's number or where the question is.
    const body = same(it.text.replace(LABEL, "")), hits = choices.filter((c) => c.body && c.body === body), x = fin(it.x) ? fromX(it.x) : null, y = fin(it.y) ? fromY(it.y) : null;
    const here = (c) => x != null && y != null && Math.abs(y - c.y) <= 220 && x > Math.min(...choices.map((q) => q.x)) - 100 && x < Math.max(...choices.map((q) => q.x)) + 200;
    const c = hits.length > 1 ? hits.filter((q) => here(q) && q.y >= y - q.h).sort((a, b) => a.y - b.y)[0] : hits[0];
    return c && (here(c) || (it.q != null && hits.length === 1)) ? { type: "text", text: c.ch, choice: { x: c.x, y: c.y }, was: it } : it;
  });
  const answered = out.some((it) => it?.choice || ((it?.type === "circle" || isText(it)) && /^\s*[(（]?[A-H][.．、)）]?\s*$/.test(String(it?.text ?? ""))));
  const end = !answered && worked && concluded(out, choices);
  return end ? [...out, { type: "text", text: end.ch, choice: { x: end.x, y: end.y } }] : out;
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
