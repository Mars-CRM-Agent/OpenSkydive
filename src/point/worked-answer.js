// An answer sent with its working in one text ("42 \n 12+30 = 42"): only the answer goes on the blank. Two lines
// cannot stand on a rule, so the block stayed at the planner's rough spot with the rule through it (macOS, dark
// worksheet, 2026-12-26).
import { questionBlanks } from "./place-question.js";

const SPLIT = /\s*(?:\\n(?![a-zA-Z])|\n)\s*/;
const bare = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
// Numbers, Latin words and single CJK letters; an "x" between numbers is a times sign, printed as × or read as x.
const parts = (v) => String(v ?? "").toLowerCase().replace(/(?<=\d\s*)[x×](?=\s*\d)/g, " ").match(/\d+(?:\.\d+)?|[a-z]+|[\u2e80-\u9fff]/g) ?? [];

const isText = (it) => typeof it?.text === "string" && (it.type ?? "text") === "text";

/** {answer, rest} of a text whose first or last line is the answer that another of its lines repeats, else null. */
export function answerOf(text) {
  const lines = String(text ?? "").trim().split(SPLIT).filter(Boolean);
  if (lines.length < 2) return null;
  for (const at of [0, lines.length - 1]) {
    const rest = lines.filter((_, i) => i !== at), a = bare(lines[at]);
    if (a && [...a].length <= 24 && rest.some((l) => bare(l) !== a && bare(l).includes(a))) return { answer: lines[at], rest };
  }
  return null;
}

/**
 * Leaves the answer of such a text on its question's blank, or on the one it was written at. Working that only repeats
 * the printed question is dropped; anything more goes right of the blank as a text of its own. blanks: blanksOf(look);
 * lines: the look's print; toItem / toItemY: screen points into the items' own space, fromItem / fromItemY back.
 */
export function workedAnswers(items, lines, blanks, look, { toItem, toItemY, fromItem, fromItemY }) {
  if (!blanks.length || !Array.isArray(items) || !items.some((it) => isText(it) && answerOf(it.text))) return items;
  const k = look.dpi ?? 1, s = look.display.width / look.image.width, asked = questionBlanks(items, lines, blanks, look), more = [];
  // One string without spaces: macOS reads "12" as one word or as "1" and "2".
  const printed = (l) => bare((lines ?? []).flatMap((line) => line.tokens ?? []).filter((t) => { const y = look.display.y + (t[2] + t[4] / 2) * s; return y > l.y - 40 * k && y < l.y + 10 * k; }).map((t) => t[0]).join(""));
  const near = (it) => {
    if (!Number.isFinite(it.x) || !Number.isFinite(it.y)) return null;
    const x = fromItem(it.x), y = fromItemY(it.y) + 10 * k;
    return blanks.filter((l) => x > l.x0 - 60 * k && x < l.x1 + 30 * k && Math.abs(l.y - y) < 32 * k).sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0] ?? null;
  };
  const out = items.map((it, i) => {
    const w = isText(it) && !it.note ? answerOf(it.text) : null, l = w && (blanks[asked.get(i)] ?? near(it));
    if (!l) return it;
    const known = printed(l), own = new Set(parts(w.answer)), news = w.rest.filter((r) => parts(r).some((p) => !known.includes(bare(p)) && !own.has(p)));
    if (news.length) more.push({ type: "text", text: news.join("\n"), x: toItem(l.x1 + 12 * k), y: toItemY(l.y - 20 * k), ...(it.color && { color: it.color }), ...(it.size && { size: it.size }) });
    return { ...it, text: w.answer };
  });
  return [...out, ...more];
}
