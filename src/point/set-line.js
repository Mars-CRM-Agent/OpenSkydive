// One line of working set in a column (lay-out.js). A sentence breaks where it fits; a line with a formula breaks where a
// hand would: after a comma, before the formula, before a later equals sign ("S/T = 5 km / 25 min" and "= 0.2 km/min").
// By width alone "t =10min" stood on two rows, "t" and "=10min" (macOS, 2026-12-26).
import { textWidth } from "./board.js";
import { wrapLines } from "./place-note.js";

const CJK = /[\u2e80-\u9fff\uff00-\uffef]/, STOP = /[，。；：、,;:]/, CLOSER = /[)\]}）】」』”’，。；：、,;:.!?！？%²³¹⁰-⁹₀-₉ⁿ]/; // a power stays with its base

/** What a break before character i of a line costs, from 0.15 for the best place to 1.4; null where there is none. */
export function breakCost(cs, i) {
  const next = cs[i], before = cs[i - 1];
  if (/\s/.test(next) || CLOSER.test(next)) return null; // a break is taken at the end of a space, never before a closing mark
  let p = i - 1;
  while (p > 0 && /\s/.test(cs[p])) p--;
  const last = cs[p], spaced = p < i - 1;
  if (/^\s*[(（]?\d+[.．、)）]\s*$/.test(cs.slice(0, i).join(""))) return null; // a step keeps its number
  if (STOP.test(last) && (spaced || CJK.test(last))) return 0.15;
  if (/[=≈]/.test(next)) return /[=≈<>]/.test(last) ? null : cs.slice(0, i).some((c) => /[=≈]/.test(c)) ? 0.35 : CJK.test(last) ? 0.5 : i <= 4 ? 1.1 /* "S₃" alone on its row */ : 0.8;
  if (/[=≈<>≤≥]/.test(last)) return 1.4;
  const so = cs.slice(0, i), open = so.reduce((n, c) => n + (/[(（]/.test(c) ? 1 : /[)）]/.test(c) ? -1 : 0), 0) > 0 || so.filter((c) => c === "|").length % 2 === 1; // "(20²" and "− 0)/(2 × 5)" were two rows (macOS, 2026-12-27)
  if (/[/×÷·*+−]/.test(next) || (next === "-" && spaced && cs[i + 1] === " ")) return !spaced ? null : /[+−-]/.test(next) && !open ? 0.95 : open ? 1.35 : 1.2; // "a = F合" and "/ m = 3 m/s²" were two rows (macOS, 2026-12-27)
  if (/[(（「“[]/.test(last)) return null;
  // A name of Chinese words before its equals sign stays whole: "AC的长 =".
  if (CJK.test(next) && CJK.test(before) && /^[\u4e00-\u9fff]{1,5}\s*[=≈]/.test(cs.slice(i).join(""))) return 1;
  const formula = !CJK.test(next) && /^(?:[A-Za-z][\u4e00-\u9fff]{1,2}(?=\s*[=≈])|[^，。；、,;\u2e80-\u9fff])*[=≈]/.test(cs.slice(i).join("")) /* "F合 =" too */;
  if (CJK.test(before) || (spaced && CJK.test(last))) return formula ? 0.2 : CJK.test(next) ? 0.45 : 0.6;
  if (CJK.test(next)) return /\d/.test(last) ? 0.9 : spaced ? 0.35 : 0.6; // "3 小时"
  return spaced ? (open ? 1.45 : 1.3) : null; // between the parts of a formula, "20 ×" and "4"
}

/**
 * The lines as the planner meant them, trimmed. It breaks its own lines at a width it guesses: a sentence goes on in the next
 * line ("自由落体是初速度为" / "0 的匀加速直线运动。"), a unit stands alone under its number ("= 45" / "m"). Such a line joins the one before
 * it, and the column breaks it where it needs to; set as given, 14 rows took 20 and ran out of the answer area (Windows, 2026-12-26).
 */
export function whole(lines) {
  const out = [];
  for (const raw of lines) {
    const l = raw.trim(), last = out.at(-1) ?? "";
    const unit = /\d$/.test(last) && /^(?:[a-zA-Z]{1,3}|[a-zA-Z]{1,3}\/[a-zA-Z]{1,3}[²³2]?|[°%])[。.]?$/.test(l) && !/^[A-H]\.?$/.test(l);
    const more = [...last].length >= 6 && /[\u4e00-\u9fff]$/.test(last) && /[。；]$/.test(l) && (/^[\u4e00-\u9fff]/.test(l) && !/^(?:故|所以|因此|答|解|即|则|由|又|得|第)/.test(l) || (/^\s{2,}/.test(raw) && /^\d+(?![.．、)）\d])/.test(l)));
    const goes = [...last].length >= 6 && /[\u4e00-\u9fff]$/.test(last) && /^[的与及或]/.test(l) && /[：:]$/.test(l); // "前 3 秒" / "的总位移减去前 2 秒的总位移：" (macOS, 2026-12-27)
    if (unit) out[out.length - 1] = `${last} ${l}`; else if (more || goes) out[out.length - 1] = last + (/^\d/.test(l) ? " " : "") + l; else out.push(l);
  }
  return out;
}

/** Lines that go on in the next one joined with it where both fit in width w: "Distance:" / "= 10 m" is one row of a long working. */
export function tight(lines, s, w) {
  const out = [];
  for (const l of lines) {
    const last = out.at(-1), one = last && `${last}${/[：，、]$/.test(last) ? "" : " "}${l}`;
    if (one && !/^\s*[(（]?\d+\s*[.．、)）]/.test(l) && (/[：:，,、]$/.test(last) || /^[=≈+]/.test(l)) && textWidth(one, s) <= w) out[out.length - 1] = one; else out.push(l);
  }
  return out;
}

// A sentence's rows; one or two characters left over for the last row take some of the row above with them.
function sentence(l, s, w) {
  const cut = wrapLines([l], s, w), few = (c) => [...c.at(-1).replace(/[^\p{L}\p{N}]/gu, "")].length < 3;
  for (let n = 1; n <= 3 && few(cut); n++) { const next = wrapLines([l], s, w - n * s); if (next.length === cut.length && !few(next)) return next; }
  return cut;
}

const WORDS = new Intl.Segmenter("zh", { granularity: "word" });
/** The places inside a word of Chinese: "根" / "据牛顿第二定律" cost no more than any other break, and the first one won (macOS, 2026-12-27). */
const inWords = (l) => { const at = new Set(); for (const { segment, index } of WORDS.segment(l)) if (CJK.test(segment)) for (let i = 1; i < segment.length; i++) at.add(index + i); return at; };

/** {lines, broken} of a line at size s in width w. broken: what its breaks cost the reader. */
export function setLine(l, s, w) {
  if (textWidth(l, s) <= w) return { lines: [l], broken: 0 };
  if (!/[=≈]/.test(l)) { const cut = sentence(l, s, w); return { lines: cut, broken: (cut.length - 1) * 0.25 }; }
  const cs = [...l], n = cs.length, sum = [0], room = w / s;
  for (const c of cs) sum.push(sum.at(-1) + textWidth(c, 1));
  const at = [0], cost = { 0: 0 }, inside = [...l].length === l.length ? inWords(l) : new Set();
  for (let i = 1; i < n; i++) { const c = breakCost(cs, i); if (c != null) { at.push(i); cost[i] = c; } }
  at.push(n);
  // The fewest and least costly breaks whose rows all fit.
  const best = { 0: { c: 0, from: null } };
  for (const j of at.slice(1)) for (const i of at) {
    if (i >= j) break;
    let e = j;
    while (e > i && /\s/.test(cs[e - 1])) e--;
    if (!best[i] || sum[e] - sum[i] > room) continue;
    const c = best[i].c + (i ? cost[i] + 0.3 + (inside.has(i) ? 0.3 : 0) : 0) + (cost[j] === 0.45 ? 0.15 * (1 - (sum[e] - sum[i]) / room) : 0); // between two characters a full row before a short one
    if (!best[j] || c < best[j].c - 1e-9) best[j] = { c, from: i };
  }
  if (!best[n]) { const cut = wrapLines([l], s, w); return { lines: cut, broken: cut.length - 1 }; }
  const lines = [];
  let broken = 0;
  for (let j = n; j > 0; j = best[j].from) { lines.unshift(cs.slice(best[j].from, j).join("").trimEnd()); if (best[j].from) broken += cost[best[j].from]; }
  return { lines, broken };
}
