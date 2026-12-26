// Circles and underlines on the words they mean (docs/screen-board.md). A planner's coordinates on a page picture
// are often a word off; the look's text recognition (ocr-darwin.js, ocr-win32.js) knows where each word really is.
// Before the items are built, in the picture's own space (pixels, or the 0-1000 grid):
// - a circle with text ("exhausted", "C") goes round the nearest place that text is printed; without text, a small
//   circle goes round the word under or next to its centre;
// - an underline with text goes under that text, one stroke per printed line it spans; without text, it goes under
//   the printed line it was drawn on, from the first to the last word it covers.
// Items on axes, and circles far from any word, keep their coordinates.
import { simplified } from "./hant.js";
import { emptyBrackets, gridBrackets } from "./snap-bracket.js";
import { figureCorners, namesCorner } from "./figure-letters.js";
import { findLoose } from "./snap-loose.js";
import { findApprox, mergeUnderlines, rowBoxes, wholeSentence } from "./snap-sentence.js";
import { missingChoice } from "./snap-option.js";

const fin = Number.isFinite;
const norm = (s) => simplified(s).toLowerCase().normalize("NFKC").replace(/[\s.,;:!?'"“”‘’()（）、，。：；！？·]/g, "");
const box = (ts) => {
  const x0 = Math.min(...ts.map((t) => t[1])), y0 = Math.min(...ts.map((t) => t[2]));
  return { x: x0, y: y0, w: Math.max(...ts.map((t) => t[1] + t[3])) - x0, h: Math.max(...ts.map((t) => t[2] + t[4])) - y0 };
};

/** Lines top to bottom, and left to right within a printed line (recognizers return pieces of one line apart). */
export function readingOrder(lines) {
  const top = (l) => Math.min(...l.tokens.map((t) => t[2])), h = (l) => Math.max(...l.tokens.map((t) => t[4]));
  return [...lines].sort((a, b) => (Math.abs(top(a) - top(b)) < Math.min(h(a), h(b)) * 0.5 ? a.tokens[0][1] - b.tokens[0][1] : top(a) - top(b)));
}

/** Where `text` is printed: [{lines: [tokens of each printed line it spans]}], in reading order. A long text that is
 * not printed word for word (a sentence whose blank the planner filled in) is found by its first and last words. */
export function findText(lines, text) {
  const exact = findExact(lines, text);
  if (exact.length) return exact;
  const loose = findLoose(lines, text);
  if (loose.length) return loose;
  const approx = findApprox(lines, text);
  if (approx.length) return approx;
  const words = String(text ?? "").match(/[\u3400-\u9fff]|[^\s\u3400-\u9fff]+/g) ?? [];
  if (words.length < 6) return [];
  const n = Math.min(3, Math.floor(words.length / 2)), heads = findExact(lines, words.slice(0, n).join(" ")), tails = findExact(lines, words.slice(-n).join(" "));
  const out = [];
  for (const h of heads) {
    const start = h.lines[0][0], li = lines.findIndex((l) => l.tokens.includes(start));
    const tail = tails.find((t) => { const lj = lines.findIndex((l) => l.tokens.includes(t.lines.at(-1).at(-1))); return lj >= li && lj <= li + 2; });
    if (!tail) continue;
    const end = tail.lines.at(-1).at(-1), lj = lines.findIndex((l) => l.tokens.includes(end));
    const parts = [];
    for (let k = li; k <= lj; k++) {
      const ts = lines[k].tokens, a = k === li ? ts.indexOf(start) : 0, b = k === lj ? ts.indexOf(end) : ts.length - 1;
      if (a <= b) parts.push(ts.slice(a, b + 1));
    }
    out.push({ lines: parts });
  }
  return out;
}

function findExact(lines, text) {
  const want = norm(text);
  if (!want) return [];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    // The text may run on into the next two lines (a sentence that wraps).
    const seq = [];
    for (let j = i; j < Math.min(lines.length, i + 3); j++) for (const t of lines[j].tokens) seq.push({ t, line: j });
    const keys = seq.map((s) => norm(s.t[0]));
    for (let a = 0; a < seq.length && seq[a].line === i; a++) {
      if (!keys[a]) continue; // a match starts on a word, not on punctuation
      let acc = "";
      for (let b = a; b < seq.length; b++) {
        acc += keys[b];
        if (!want.startsWith(acc) && !acc.startsWith(want) && !(b === a && keys[a].includes(want))) break;
        if (acc.startsWith(want) || (b === a && keys[a].includes(want))) {
          const parts = new Map();
          for (const s of seq.slice(a, b + 1)) parts.set(s.line, [...(parts.get(s.line) ?? []), s.t]);
          // exact: the match is whole words (an option's "B." for "B"), not part of a longer printed word ("B，O").
          // option: a single letter printed as a choice label ("B." "B、" "(B)"), the usual meaning of circling "B".
          // A label read together with its choice ("C.ao" for "C. a⁶") is an option too; label: its share of the piece.
          const m = want.length === 1 && b === a ? /^[(（]?[A-Za-z][.．、)）]/.exec(seq[a].t[0]) : null;
          const option = !!m && norm(m[0]) === want;
          const t = seq[a].t, label = option && m[0].length < [...String(t[0])].length ? [[m[0], t[1], t[2], (t[3] * m[0].length) / [...String(t[0])].length, t[4]]] : null;
          out.push({ lines: label ? [label] : [...parts.values()], exact: acc === want || option, option });
          break;
        }
      }
    }
  }
  return out.sort((x, y) => Number(y.option) - Number(x.option) || Number(y.exact) - Number(x.exact));
}

/**
 * Items with circles and underlines moved onto the printed words. ocr: the look's lines in picture pixels; toItem /
 * fromItem convert between picture pixels and the items' space. Returns {items, snapped} (snapped: item numbers).
 */
export function snapItems(items, ocr, { toItem = (v) => v, toItemY = toItem, fromItem = (v) => v, fromItemY = fromItem, grid = null, window: win = null } = {}) {
  if (!Array.isArray(items) || !ocr?.length) return { items, snapped: [] };
  const lines = readingOrder(ocr.filter((l) => l.tokens?.length));
  const all = lines.flatMap((l) => l.tokens);
  // A sentence runs on through the words of the front window only: another app's words beside the page fell between
  // its rows in reading order, so "The garden taught us that patience is" read as no sentence's start and was
  // underlined to the blank only (Mac settings window beside Safari, 2026-12-25). The page outside that window
  // (or no window) reads all words.
  const inWin = (t) => !win || (t[1] + t[3] / 2 >= win.x && t[1] + t[3] / 2 <= win.x + win.w && t[2] + t[4] / 2 >= win.y && t[2] + t[4] / 2 <= win.y + win.h);
  const seq = all.filter(inWin), flatOf = (ts) => (ts.every((t) => seq.includes(t)) ? seq : null);
  const out = [], snapped = [], spans = [];
  const segmentsOf = (parts) => parts.map((p) => { const yy = toItemY(p.y + p.h + Math.max(2, p.h * 0.12)); return [[toItem(p.x), yy], [toItem(p.x + p.w), yy]]; });
  const corners = figureCorners(items);
  items.forEach((it, i) => {
    if (!it || typeof it !== "object" || it.on === "axes") return out.push(it);
    const placed = fin(it.x) && fin(it.y);
    if (it.type === "circle" && (placed || it.text)) {
      // With text and no coordinates, the first place the text is printed.
      const cx = placed ? fromItem(it.x) : 0, cy = placed ? fromItemY(it.y) : 0, r = fromItem(fin(it.r) ? it.r : fin(it.rx) ? it.rx : 18);
      let target = null;
      if (it.text) {
        // Whole-word matches first; among them the one nearest the planner's spot (a part of a longer word counts 200 px further).
        let found = findText(lines, it.text);
        // A choice letter ("B", "C.") is circled only where it is printed as a choice label; the same letter inside a
        // question ("求点 A、B 的坐标") counts only right at the planner's own spot. Recognizers misread small labels
        // ("B." as "&" on Windows), so with no label found the circle stays where the planner put it.
        const letter = /^[(（]?[A-Za-z][.．、)）]?$/.test(String(it.text).trim());
        if (letter) found = found.filter((h) => h.option || (placed && h.exact && Math.hypot(box(h.lines.flat()).x + box(h.lines.flat()).w / 2 - cx, box(h.lines.flat()).y + box(h.lines.flat()).h / 2 - cy) <= Math.max(24, 1.5 * r)));
        const hits = found.map((h) => ({ ...box(h.lines.flat()), far: h.option ? 0 : h.exact ? 100 : 200 }));
        // A label the recognizer skipped, from the labels it read (snap-option.js); never the planner's spot alone.
        const gone = letter && !hits.length ? missingChoice(lines, String(it.text).trim().replace(/^[(（]/, "")[0], grid, cx, cy) : null;
        if (gone) hits.push({ ...gone, far: 0 });
        const dist = (a) => (placed ? Math.hypot(a.x + a.w / 2 - cx, a.y + a.h / 2 - cy) : 0) + a.far;
        target = hits.sort((a, b) => dist(a) - dist(b))[0] ?? null;
        if (placed && target && Math.hypot(target.x + target.w / 2 - cx, target.y + target.h / 2 - cy) > Math.max(160, 4 * r)) target = null;
        // A choice label is about one letter and a stop wide: its share of "C.a⁶" ran the ring over a⁶ (Mac m25).
        if (letter && target && target.w > target.h) target = { ...target, w: target.h * 0.85 };
        // ... starting where its ink starts: a recognizer box begins a few px before the letter, and the ring round "C"
        // (read with its choice as "Cas") sat left of it and ran through the letter (Mac m26).
        if (letter && target) target = { ...target, x: inkStart(grid, target) };
      } else {
        const near = all.map((t) => ({ t, d: Math.hypot(t[1] + t[3] / 2 - cx, t[2] + t[4] / 2 - cy) })).sort((a, b) => a.d - b.d)[0];
        if (near && near.d <= Math.max(14, r * 1.5) && near.t[3] <= r * 3.2) target = box([near.t]);
        // A circle beside a choice label read together with its choice ("B. 去掉点 (1, 2) 的直线"): the label's share of it.
        if (!target) {
          const label = all.map((t) => { const m = /^[(（]?[A-H][.．、)）]/.exec(String(t[0])); if (!m) return null;
            // A label is about one em wide ("C."): shared out evenly over "C.a⁶" it took half the piece and the ring ran over a⁶.
            const w = Math.min((t[3] * m[0].length) / Math.max(1, [...String(t[0])].length), t[4] * 0.75);
            return { b: { x: t[1], y: t[2], w, h: t[4] }, d: Math.hypot(t[1] + w / 2 - cx, t[2] + t[4] / 2 - cy) }; })
            .filter(Boolean).sort((p, q) => p.d - q.d)[0];
          if (label && label.d <= Math.max(40, r * 3)) target = label.b;
        }
      }
      if (!target) return out.push(it);
      const padX = Math.max(6, target.h * 0.35), padY = Math.max(5, target.h * 0.4);
      // Each side no further than the gap to the next printed word on its row (the ring round "B." ran over 去, round
      // "C." over a⁶: Mac, 2026-12-25): a lopsided ring keeps clear of both.
      const row = all.filter((t) => Math.abs(t[2] + t[4] / 2 - (target.y + target.h / 2)) < target.h * 0.6);
      // (A label read together with its choice, "C.ao", has its choice right after it: no gap.)
      const joined = row.some((t) => t[1] <= target.x + 1 && t[1] + t[3] > target.x + target.w + 2);
      // The next word by where it starts: recognizer boxes of a label and the character after it overlap ("B." 581-595,
      // 去 from 593, Mac m25), and an overlapping one used to count as no neighbour, so the ring took its full pad over 去.
      let gapR = joined ? 0 : Math.min(Infinity, ...row.filter((t) => t[1] > target.x + target.w / 2).map((t) => t[1] - (target.x + target.w)));
      if (gapR < 0) { target = { ...target, w: target.w + gapR - 1 }; gapR = 0; }
      const gapL = Math.min(Infinity, ...row.map((t) => target.x - (t[1] + t[3])).filter((g) => g >= -1));
      // The ring's stroke is about 3 px wide: it keeps 40% of the gap clear (at 0.8 it touched 去, Mac m25).
      const pr = gapR === 0 ? 1 : Math.min(padX, Math.max(2, gapR * 0.6)), pl = Math.min(padX, Math.max(2, gapL * 0.6));
      const { r: _r, ...rest } = it;
      out.push({ ...rest, x: toItem(target.x + (target.w + pr - pl) / 2), y: toItemY(target.y + target.h / 2), rx: toItem((target.w + pl + pr) / 2), ry: toItem(target.h / 2 + padY) });
      snapped.push(i + 1);
      return;
    }
    const drawn = Array.isArray(it.from) && Array.isArray(it.to) && [...it.from, ...it.to].every(fin);
    if (it.type === "underline" && (drawn || it.text)) {
      const fx = drawn ? fromItem(it.from[0]) : 0, tx = drawn ? fromItem(it.to[0]) : 0, y = drawn ? fromItemY((it.from[1] + it.to[1]) / 2) : 0;
      let parts = null;
      if (it.text) {
        const hits = findText(lines, it.text);
        // The drawn line is under its words: of several places that print them, the one whose foot and start are nearest.
        const off = (h) => { const b = box(h.lines[0]); return Math.abs(b.y + b.h - y) + 0.3 * Math.abs(b.x - Math.min(fx, tx)); };
        const pick = !drawn ? hits[0] : hits.sort((a, b) => off(a) - off(b))[0];
        // The whole sentence it starts, one stroke per printed row (snap-sentence.js).
        const flat = pick && flatOf(pick.lines.flat()), range = flat && wholeSentence(flat, pick.lines, it.text);
        if (range) { parts = rowBoxes(flat, range); spans.push({ i: out.length, range }); } else if (pick) parts = pick.lines.map(box);
      } else {
        const line = lines.map((l) => box(l.tokens)).filter((b) => y >= b.y - b.h * 0.2 && y <= b.y + b.h * 1.8 && b.x < Math.max(fx, tx) && b.x + b.w > Math.min(fx, tx))
          .sort((a, b) => Math.abs(a.y + a.h - y) - Math.abs(b.y + b.h - y))[0];
        if (line) {
          // Every recognized piece of that printed line (a blank splits one line into pieces), and the words whose middle
          // the drawn line passes under.
          const mid = line.y + line.h / 2;
          const row = lines.filter((l2) => { const bb = box(l2.tokens); return Math.abs(bb.y + bb.h / 2 - mid) < Math.min(bb.h, line.h) * 0.5; }).flatMap((l2) => l2.tokens);
          const covered = row.filter((t) => t[1] + t[3] / 2 >= Math.min(fx, tx) && t[1] + t[3] / 2 <= Math.max(fx, tx));
          // A sentence it starts runs on to its end (snap-sentence.js), as an underline with text does.
          const flat = covered.length ? flatOf(covered) : null, range = flat && wholeSentence(flat, [covered], covered.map((t) => t[0]).join(" "));
          // A line that goes on with a sentence from the row above ends at its full stop, one or two words past it
          // drawn short of the next sentence ("in growing food. Now the", Mac m27 english-2).
          const stop = covered.findIndex((t) => /[.!?。！？]$/.test(String(t[0]))), runs = range && range[1] > flat.indexOf(covered.at(-1));
          if (!runs && stop >= 0 && stop < covered.length - 1 && covered.length - 1 - stop <= 2) covered.splice(stop + 1);
          if (runs) { parts = rowBoxes(flat, range); spans.push({ i: out.length, range }); } else if (covered.length) parts = [box(covered)];
        }
      }
      if (!parts?.length) return out.push(it);
      const segments = segmentsOf(parts);
      out.push({ ...it, from: segments[0][0], to: segments[0][1], segments, snapped: true });
      snapped.push(i + 1);
      return;
    }
    // A choice letter written as the answer goes in its question's empty brackets nearby.
    if ((it.type ?? "text") === "text" && placed && /^\s*[A-H]\s*$/.test(String(it.text ?? "")) && !namesCorner(it, corners, fin(it.size) ? it.size : 16)) {
      const size = fromItem(fin(it.size) ? it.size : 16);
      const bx = fromItem(it.x) + size * 0.3, by = fromItemY(it.y) + size * 0.6, reach = Math.max(160, size * 8);
      // The brackets the words give, then their own ink: the words' line is as tall as a stacked fraction on it, so a
      // letter sized and centred from it came out large and on ")" (Mac m23, 2026-12-25).
      const ob = emptyBrackets(lines, bx, by, reach), gb = gridBrackets(grid, ob?.x ?? bx, ob?.y ?? by, ob ? Math.max(40, ob.h * 1.5) : reach);
      const at = gb ?? ob;
      if (at) {
        // As tall as the brackets and no wider than the gap between them (a capital is about 0.65 of its size wide).
        const z = Math.min(size, at.h * 1.15, at.w ? at.w / 0.8 : Infinity);
        out.push({ ...it, ...(z < size && { size: toItem(z) }), x: toItem(at.x - z * 0.34), y: toItemY(at.y - z * 0.6), fixed: true });
        snapped.push(i + 1);
        return;
      }
    }
    out.push(it);
  });
  mergeUnderlines(out, spans, seq, segmentsOf);
  return { items: out, snapped };
}

// The first inked column at or after a box's left edge (less 4 px), on the picture rows through its middle (look.js grid).
function inkStart(grid, b) {
  if (!grid?.inkL) return b.x;
  const { cols, cell, ink, inkL } = grid, r = Math.floor((b.y + b.h / 2) / cell);
  for (let c = Math.max(0, Math.floor((b.x - 4) / cell)); c < cols && c * cell < b.x + b.w / 2; c++) {
    const i = r * cols + c, x = c * cell + inkL[i];
    if (ink[i] && x >= b.x - 4) return Math.min(x, b.x + b.w / 2);
  }
  return b.x;
}
