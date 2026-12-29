// A sentence underlined whole (docs/screen-board.md). Planners underline a main-idea sentence that wraps as one item
// whose last words recognition misread ("growing" read as "groy 、 l-ng"), as its first line only, or as two items, one
// per line, each its own colour (Windows v18, 2026-12-25). Here, in the look's picture pixels:
// - findApprox finds text letter by letter, so a word read as two pieces or with wrong letters still matches;
// - wholeSentence runs an underline of five or more words that starts a sentence on to the sentence's end;
// - mergeUnderlines makes underlines that continue one another one underline, in the first one's colour;
// - rowBoxes gives one box per printed row, so the stroke also runs under a blank inside the sentence.

import { simplified } from "./hant.js";

const key = (s) => simplified(s).toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
const CJK = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
const END = /[.!?。！？]["'”’)）]?$/;
// A sentence ends at a token with a closing mark unless the words go on in lower case on its row: recognition read a
// blank's left end as a full stop ("patience is." before "____ (important) thing", Mac m24, 2026-12-25).
const ends = (flat, k) => {
  if (!END.test(String(flat[k]?.[0] ?? "").trim())) return false;
  const t = flat[k], n = flat[k + 1];
  return !(n && Math.abs(n[2] + n[4] / 2 - (t[2] + t[4] / 2)) < t[4] * 0.6 && /^[(（"'“‘\-–_]*\p{Ll}/u.test(String(n[0])));
};
const box = (ts) => {
  const x0 = Math.min(...ts.map((t) => t[1])), y0 = Math.min(...ts.map((t) => t[2]));
  return { x: x0, y: y0, w: Math.max(...ts.map((t) => t[1] + t[3])) - x0, h: Math.max(...ts.map((t) => t[2] + t[4])) - y0 };
};

// Whether the letter b is read right after a: in the same piece, or in the next one of a line written without spaces.
const goesOn = (lines, a, b) => a.t === b.t || (a.line === b.line && CJK.test(a.c) && CJK.test(b.c) && simplified(a.t[0]).endsWith(a.c) && simplified(b.t[0]).startsWith(b.c) && lines[a.line].tokens.indexOf(b.t) === lines[a.line].tokens.indexOf(a.t) + 1);

/** Where `text` is printed, letters compared with up to one in seven wrong (at least 8 letters); like findText. */
export function findApprox(lines, text) {
  const want = key(text);
  if (want.length < 8) return [];
  const most = Math.floor(want.length / 7), out = [];
  for (let i = 0; i < lines.length; i++) {
    // The letters of this line and the next two, each letter knowing its token.
    const chars = [];
    for (let j = i; j < Math.min(lines.length, i + 3); j++) for (const t of lines[j].tokens) for (const c of key(t[0])) chars.push({ c, t, line: j });
    if (!chars.length || chars[0].line !== i) continue;
    // Edit distance of `want` against any stretch of `chars` that starts on line i (Sellers), keeping each stretch's start.
    let cost = Array.from({ length: chars.length + 1 }, (_, j) => (chars[j]?.line === i ? 0 : Infinity));
    let from = Array.from({ length: chars.length + 1 }, (_, j) => j);
    for (let a = 1; a <= want.length; a++) {
      const c2 = [a], f2 = [0];
      for (let j = 1; j <= chars.length; j++) {
        const sub = cost[j - 1] + (chars[j - 1].c === want[a - 1] ? 0 : 1), del = cost[j] + 1, ins = c2[j - 1] + 1;
        const m = Math.min(sub, del, ins);
        c2[j] = m; f2[j] = m === sub ? from[j - 1] : m === del ? from[j] : f2[j - 1];
      }
      cost = c2; from = f2;
    }
    let end = -1;
    for (let j = 1; j <= chars.length; j++) if (cost[j] <= most && (end < 0 || cost[j] < cost[end])) end = j;
    if (end < 0 || from[end] >= chars.length || chars[from[end]].line !== i) continue;
    // The last letter misread costs the same as the last letter left out: the print's own letter there belongs to it. The end
    // of a sentence stayed without its line, "乾淨" read as "乾浮" (Windows, 2026-12-26).
    if (cost[end] > 0 && cost[end + 1] === cost[end] && from[end + 1] === from[end] && goesOn(lines, chars[end - 1], chars[end])) end++;
    const parts = new Map();
    for (const ch of chars.slice(from[end], end)) { const p = parts.get(ch.line) ?? []; if (p.at(-1) !== ch.t) p.push(ch.t); parts.set(ch.line, p); }
    out.push({ lines: [...parts.values()], exact: false, option: false });
  }
  return out;
}

/** The tokens of `hit` (findText's lines) as [first, last] indexes in reading order, run on to the end of the sentence
 * when `text` is five or more words and starts a sentence that does not end where the hit does. */
export function wholeSentence(flat, hit, text) {
  const ts = hit.flat(), a = flat.indexOf(ts[0]), b = flat.indexOf(ts.at(-1));
  if (a < 0 || b < 0) return null;
  const words = String(text ?? "").trim().split(/\s+/).length;
  const starts = a === 0 || ends(flat, a - 1);
  if (words < 5 || !starts || ends(flat, b)) return [a, b];
  for (let k = b + 1; k < Math.min(flat.length, b + 30); k++) if (ends(flat, k)) return [a, k];
  return [a, b];
}

/** One box per printed row of the tokens flat[a..b] (pieces a blank splits apart stay one row), top to bottom. */
export function rowBoxes(flat, [a, b]) {
  const rows = [];
  for (const t of flat.slice(a, b + 1)) {
    const mid = t[2] + t[4] / 2, row = rows.find((r) => Math.abs(r.mid - mid) < Math.min(r.h, t[4]) * 0.5);
    if (row) row.ts.push(t); else rows.push({ mid, h: t[4], ts: [t] });
  }
  return rows.map((r) => box(r.ts)).sort((p, q) => p.y - q.y);
}

/** Underlines (`spans`: {i, range}) whose words continue one another, at most three words apart, become the first
 * one: its strokes run over both, in its colour; the others are marked merged and draw nothing (board.js). */
export function mergeUnderlines(out, spans, flat, segmentsOf) {
  const list = [...spans].sort((p, q) => p.range[0] - q.range[0]);
  for (let k = 1; k < list.length; k++) {
    const head = list.slice(0, k).reverse().find((s) => !s.merged), s = list[k];
    if (!head || s.range[0] > head.range[1] + 4) continue;
    head.range = [head.range[0], Math.max(head.range[1], s.range[1])];
    s.merged = true;
    const segments = segmentsOf(rowBoxes(flat, head.range));
    out[head.i] = { ...out[head.i], from: segments[0][0], to: segments[0][1], segments };
    out[s.i] = { ...out[s.i], merged: true };
  }
}
