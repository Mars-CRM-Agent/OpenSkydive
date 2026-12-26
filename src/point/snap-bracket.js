// A choice answer goes in its question's brackets (docs/screen-board.md): a text item that is one choice letter
// ("B") near an empty pair of brackets printed on the page ("的图像是（　）") moves to the middle of that pair. The
// recognizers return words or runs of characters, so each piece's width is shared out over its characters.

import { mathText } from "./mathtext.js";

/** Every character of a printed line with its own box, [{ch, x, y, w, h}], left to right. */
export function charsOf(line) {
  return line.tokens.flatMap((t) => {
    const cs = [...String(t[0])].filter((c) => !/\s/.test(c)), w = t[3] / Math.max(1, cs.length);
    return cs.map((ch, k) => ({ ch, x: t[1] + k * w, y: t[2], w, h: t[4] }));
  }).sort((a, b) => a.x - b.x);
}

/** The middle of the empty bracket pair nearest (x, y) within `reach` picture pixels: {x, y, h}, or null. */
export function emptyBrackets(lines, x, y, reach) {
  let best = null;
  const take = (mx, my, h, room = null) => { const d = Math.hypot(mx - x, my - y); if (d <= reach && (!best || d < best.d)) best = { x: mx, y: my, h, d, ...(room && { room }) }; };
  for (const line of lines) {
    // A pair read as one piece with its inside ("（）" 57 px wide, or "是（　）"): characters before it are about as
    // wide as the line is high, the brackets themselves about half that.
    for (const t of line.tokens) {
      const text = String(t[0]), m = /[(（]\s*[)）]/.exec(text);
      if (!m) continue;
      const cs = [...text], at = [...text.slice(0, m.index)].length, after = cs.length - at - [...m[0]].length, cw = Math.min(t[4], t[3] / cs.length);
      const x0 = t[1] + at * cw, x1 = t[1] + t[3] - after * cw;
      if (x1 - x0 - cw >= t[4] * 0.8) take((x0 + x1) / 2, t[2] + t[4] / 2, t[4], x1 - x0);
    }
  }
  for (const line of lines) {
    const cs = charsOf(line);
    // An opening bracket with nothing read after it on its line, or a wide gap: the closing one went unread (Windows
    // often drops "）"), so the inside starts right after it.
    for (let k = 0; k < cs.length; k++) {
      const c = cs[k], next = cs[k + 1];
      if (/[(（]/.test(c.ch) && (!next || next.x - (c.x + c.w) > c.h * 2.5)) take(c.x + c.w + c.h, c.y + c.h / 2, c.h);
    }
    for (let k = 0; k + 1 < cs.length; k++) {
      if (!/[(（]/.test(cs[k].ch) || !/[)）]/.test(cs[k + 1].ch)) continue;
      const a = cs[k], b = cs[k + 1], mx = (a.x + a.w + b.x) / 2, my = a.y + a.h / 2;
      if (b.x - (a.x + a.w) < a.h * 0.8) continue; // no room for an answer between them
      take(mx, my, a.h, b.x + b.w - a.x);
    }
  }
  return best;
}

/**
 * The same, from the picture's ink when no words were read there (Mac Vision skipped a whole question line with a
 * stacked fraction in it, 2026-12-25, and "B" landed among the choices): at a line's end, a mark, an empty gap of two
 * to five cells on paper, a mark of one or two cells, then nothing for four cells. grid: the look's ink grid.
 */
export function gridBrackets(grid, x, y, reach) {
  if (!grid?.ink) return null;
  const { cols, rows, cell, ink, lum, inkY, inkH } = grid, at = (r, c) => c >= 0 && c < cols && ink[r * cols + c];
  let best = null;
  for (let r = Math.max(0, Math.floor((y - reach / 4) / cell)); r <= Math.min(rows - 1, Math.floor((y + reach / 8) / cell)); r++) {
    for (let a = 1; a < cols - 8; a++) {
      if (!at(r, a) || !at(r, a - 1) && !at(r, a - 2)) continue;
      let b = a + 1;
      while (b < cols && !at(r, b)) b++;
      const gap = b - a - 1;
      if (gap < 2 || gap > 5 || b >= cols) continue;
      let e = b;
      while (e < cols && at(r, e)) e++;
      if (e - b > 2) continue;
      let k = e;
      while (k < cols && k < e + 4 && !at(r, k)) k++;
      if (k < e + 4) continue;
      // Paper is light, or the same dark tone in the gap and after the brackets (a page in dark mode).
      let paper = true;
      for (let c = a + 1; c < b; c++) paper = paper && (lum[r * cols + c] > 150 || (e < cols && Math.abs(lum[r * cols + c] - lum[r * cols + e]) < 12));
      if (!paper) continue;
      // Its middle from the closing bracket's own ink over the rows it spans, finer than a cell (the audit took a "B"
      // under the brackets for one in them).
      let wy = 0, wh = 0, top = Infinity, bottom = -Infinity;
      for (let rr = Math.max(0, r - 1); rr <= Math.min(rows - 1, r + 1); rr++) {
        const i = rr * cols + b, h = inkH?.[i] ?? 0;
        if (!ink[i] || !h) continue;
        wy += inkY[i] * h; wh += h; top = Math.min(top, inkY[i] - h / 2); bottom = Math.max(bottom, inkY[i] + h / 2);
      }
      const mx = ((a + 1 + b) / 2) * cell, my = wh ? wy / wh : (r + 0.5) * cell, d = Math.hypot(mx - x, my - y);
      if (d <= reach && (!best || d < best.d)) best = { x: mx, y: my, h: wh ? Math.max(cell * 1.2, bottom - top) : cell * 1.4, w: gap * cell, d };
    }
  }
  return best;
}

/**
 * The spot for an answer near (x, y): the pair the words give, then its own ink, finer than a line's height. A wide pair,
 * "是（　　）", has a gap before its opening bracket too, which the ink alone read as the pair: "B" stood outside it, left
 * of the bracket, in every take (macOS, 2026-12-26). Ink counts only inside the pair that was read.
 * read: which pairs count; y0, near: where to look for ink, and how far, when no pair was read.
 */
export function bracketSpot(lines, grid, x, y, reach, { read = (b) => b, y0 = y, near = reach } = {}) {
  const ob = read(lines ? emptyBrackets(lines, x, y, reach) : null);
  const gb = grid ? gridBrackets(grid, ob?.x ?? x, ob?.y ?? y0, ob ? Math.max(40, ob.h * 1.5) : near) : null;
  return { ob, gb: gb && ob?.room && Math.abs(gb.x - ob.x) > ob.room * 0.3 ? null : gb };
}

/** The size of a letter in that pair, in picture pixels: near the line's own letters, no wider than the pair. */
export const letterSize = (ob, gb) => Math.min((ob ?? gb).h * (ob ? 0.8 : 0.95), (ob?.room ? ob.room - ob.h : gb?.w ?? Infinity) / 0.8);

/**
 * A choice's letter given with its question's number and no place, {q: "1", text: "B"}: into the empty brackets between that
 * number and the next one. Without a place it was sent back as an item that cannot be drawn.
 */
function lettersOf(items, lines, grid, { toItem, toItemY, toSize }) {
  const no = (l) => /^\s*[(（]?(\d{1,2})\s*[.．、)）]/.exec((l.tokens ?? []).map((t) => t[0]).join(""))?.[1];
  const waits = (it) => (it?.type ?? "text") === "text" && it.q != null && !Number.isFinite(it.x) && /^\s*[A-H]\s*$/.test(String(it.text ?? ""));
  return !items.some(waits) ? items : items.map((it) => {
    if (!waits(it)) return it;
    const a = (lines ?? []).findIndex((l) => no(l) === String(it.q).replace(/\D/g, "")), n = a < 0 ? -1 : lines.findIndex((l, i) => i > a && no(l));
    if (a < 0) return it;
    const own = lines.slice(a, n < 0 ? a + 8 : n), t = own.at(-1).tokens[0], { ob, gb } = bracketSpot(own, grid, t[1], own[0].tokens[0][2], 4000, { read: (b) => b }), at = ob && (gb ?? ob);
    if (!at) return it;
    const z = letterSize(ob, gb), { free, beside, ...rest } = it;
    return { ...rest, size: toSize(z), x: toItem(at.x - z * 0.34), y: toItemY(at.y - z * 0.6), fixed: true, added: "letter" };
  });
}

/**
 * With working on the board, a circle without words by a printed choice ("B. 25 m") is that choice's answer: it goes round the
 * label, and its letter into the brackets. It went round "B. 25" and the brackets stayed empty (macOS, 2026-12-26).
 */
export function choiceRings(items, lines, { fromX, fromY }) {
  if (!lines || !items.some((it) => (it?.type ?? "text") === "text" && mathText(String(it?.text ?? "")).trim().split(/\n+/).length >= 3)) return items;
  return items.map((it) => {
    if (it?.type !== "circle" || it.text || !Number.isFinite(it.x) || !Number.isFinite(it.y)) return it;
    const x = fromX(it.x), y = fromY(it.y);
    let best = null;
    for (const l of lines) charsOf(l).forEach((c, i, cs) => {
      if (!/[A-H]/.test(c.ch) || !/[.．、]/.test(cs[i + 1]?.ch ?? "") || (i && c.x - (cs[i - 1].x + cs[i - 1].w) < c.h * 0.5)) return;
      const dx = x - (c.x + c.w / 2), dy = Math.abs(y - (c.y + c.h / 2));
      if (dy <= c.h && dx > -c.h && dx < c.h * 4 && (!best || Math.abs(dx) < best.d)) best = { ch: c.ch, d: Math.abs(dx) };
    });
    return best ? { ...it, text: `${best.ch}.` } : it;
  });
}

/**
 * A choice the planner circled but whose letter it never wrote: the letter goes into the empty brackets of the question
 * just above (Mac m23, 2026-12-25: option B circled, "( )" of question 2 left empty). Items in, items out; nothing
 * changes when a letter text is already there or no empty brackets lie within a few lines above the circle.
 */
export function letterForCircles(items, lines, grid, { toItem, toItemY, fromItem, fromItemY, toSize = toItem }) {
  items = lettersOf(items, lines, grid, { toItem, toItemY, toSize });
  const letters = new Set(items.filter((it) => (it.type ?? "text") === "text" && /^\s*[A-H]\s*$/.test(String(it.text ?? ""))).map((it) => it.text.trim()));
  const extra = [];
  for (const it of items) {
    const m = it.type === "circle" && Number.isFinite(it.x) && Number.isFinite(it.y) && /^\s*[(（]?([A-H])[.．、)）]?\s*$/.exec(String(it.text ?? ""));
    if (!m || letters.has(m[1])) continue;
    const cx = fromItem(it.x), cy = fromItemY(it.y), up = (b) => b && b.y < cy - 4 && cy - b.y <= 160;
    const { ob, gb } = bracketSpot(lines, grid, cx, cy, 260, { read: (b) => (up(b) ? b : null), y0: cy - 30, near: 200 }), at = up(gb) ? gb : ob;
    if (!at) continue;
    const z = letterSize(ob, gb);
    extra.push({ type: "text", text: m[1], color: "blue", size: toSize(z), x: toItem(at.x - z * 0.34), y: toItemY(at.y - z * 0.6), fixed: true, added: "letter" });
    letters.add(m[1]);
  }
  return extra.length ? [...items, ...extra] : items;
}
