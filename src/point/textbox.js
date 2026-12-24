// The size of a board text block in screen units (docs/screen-board.md). A line may hold stacked fractions: the
// planner's \frac{a}{b} drawn as a over a bar over b (founder, 2026-12-24: "((x+1)(x-1))/(x-1)" on one line is
// hard to read). Such a text carries fracs: per line null, or its pieces, each a string or {n, d}; its lines stay
// the plain form (a/b), which an app that does not draw fractions shows as before. A line with a fraction is
// taller; every place that measures text (avoidance, checks, both apps) measures it here or the same way.
import { FRAC_CLOSE, FRAC_MID, FRAC_OPEN, wrapPart } from "./mathtext.js";

export const LINE = 1.3, FRAC_LINE = 2.5, FRAC_SCALE = 0.85;

/** A line's width in screen units, roughly: CJK and full-width characters a full em, others about 0.58 em. */
export function textWidth(line, size) {
  let w = 0;
  for (const ch of line) w += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? size : /[\u0300-\u036f]/.test(ch) ? 0 : size * 0.58;
  return w;
}

const MARKED = new RegExp(`${FRAC_OPEN}([^${FRAC_OPEN}${FRAC_MID}${FRAC_CLOSE}]*)${FRAC_MID}([^${FRAC_OPEN}${FRAC_MID}${FRAC_CLOSE}]*)${FRAC_CLOSE}`, "g");

/** A line as mathText({stack: true}) gave it -> {line: plain form, pieces: null or [string | {n, d}]}. */
export function splitFractions(marked) {
  const pieces = [];
  let at = 0, found = false;
  for (const m of marked.matchAll(MARKED)) {
    if (m.index > at) pieces.push(marked.slice(at, m.index));
    pieces.push({ n: m[1].trim(), d: m[2].trim() });
    at = m.index + m[0].length;
    found = true;
  }
  if (at < marked.length) pieces.push(marked.slice(at));
  const plain = marked.replace(MARKED, (_, n, d) => `${wrapPart(n.trim())}/${wrapPart(d.trim())}`).replace(/[\uE000-\uE002]/g, "");
  return { line: plain, pieces: found ? pieces : null };
}

const fracWidth = (p, size) => Math.max(textWidth(p.n, size * FRAC_SCALE), textWidth(p.d, size * FRAC_SCALE)) + size * 0.3;
const pieces = (t, i) => t.fracs?.[i] ?? null;

/** Line i's width. */
export function lineWidth(t, i) {
  const ps = pieces(t, i);
  return ps ? ps.reduce((w, p) => w + (typeof p === "string" ? textWidth(p, t.size) : fracWidth(p, t.size)), 0) : textWidth(t.lines[i] ?? "", t.size);
}
/** Line i's height (its share of the block, gap included). */
export const lineHeight = (t, i) => t.size * (pieces(t, i) ? FRAC_LINE : LINE);
/** Line i's top, from the block's top. */
export function lineTop(t, i) {
  let y = 0;
  for (let k = 0; k < i; k++) y += lineHeight(t, k);
  return y;
}
export const textHeight = (t) => lineTop(t, t.lines.length);
export const blockWidth = (t) => Math.max(0, ...t.lines.map((_, i) => lineWidth(t, i)));
export const textCorners = (t) => [[t.x, t.y], [t.x + blockWidth(t), t.y + textHeight(t)]];
