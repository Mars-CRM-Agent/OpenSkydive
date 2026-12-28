// A choice answer goes in its question's brackets (docs/screen-board.md): a text item that is one choice letter
// ("B") near an empty pair of brackets printed on the page ("的图像是（　）") moves to the middle of that pair. The
// recognizers return words or runs of characters, so each piece's width is shared out over its characters.

/** Every character of a printed line with its own box, [{ch, x, y, w, h}], left to right. */
export function charsOf(line) {
  return line.tokens.flatMap((t) => {
    const cs = [...String(t[0])].filter((c) => !/\s/.test(c)), w = t[3] / Math.max(1, cs.length);
    return cs.map((ch, k) => ({ ch, x: t[1] + k * w, y: t[2], w, h: t[4] }));
  }).sort((a, b) => a.x - b.x);
}

// The closing bracket nobody read, from the ink: right of the opening one c, an empty gap of at least a letter, then one
// thin mark with nothing after it. Returns the middle between the two and their distance, or null.
function closingInk(grid, c) {
  if (!grid?.ink) return null;
  const { cols, cell, ink } = grid, on = (k) => [0.3, 0.5, 0.7].some((f) => ink[Math.floor((c.y + c.h * f) / cell) * cols + k]), last = Math.min(cols, Math.ceil((c.x + c.h * 6) / cell));
  let a = Math.floor(c.x / cell);
  while (a < last && !on(a)) a++;
  let e = a;
  while (e < last && on(e)) e++;
  let b = e;
  while (b < last && !on(b)) b++;
  let f = b;
  while (f < last && on(f)) f++;
  if (b >= last || e - a > 3 || f - b > 3 || (b - e) * cell < c.h * 0.8 || [0, 1, 2].some((k) => on(f + k))) return null;
  return { x: ((e + b) / 2) * cell, room: (f - a) * cell };
}

/**
 * A pair of brackets of which nothing was read, from its ink: two thin marks with an empty gap of a letter or more, at the
 * end of the question's last line or alone on the row under it, and nothing else on that row for some letters. Windows reads no
 * word of "（　　）" on a line of its own, and the answer had no place (2026-12-26). lines: those above the choices; y: the first choice's.
 */
export function inkPair(grid, lines, x, y) {
  const l = (lines ?? []).map((q) => ({ t: q.tokens[0], e: q.tokens.at(-1) })).filter((q) => q.t[1] <= x + q.t[4] && q.t[2] + q.t[4] < y && y - q.t[2] < 260).sort((a, b) => b.t[2] - a.t[2])[0];
  if (!grid?.ink || !l) return null;
  const { cols, rows, cell, ink } = grid, h = Math.max(l.t[4], l.e[4]), after = closingInk(grid, { x: l.e[1] + l.e[3] + cell, y: l.t[2], h });
  if (after) return { x: after.x, y: l.t[2] + h / 2, h, room: after.room };
  const c0 = Math.max(0, Math.floor((l.t[1] - h) / cell)), c1 = Math.min(cols, Math.ceil((l.t[1] + h * 8) / cell)), any = (r) => { for (let c = c0; c < c1; c++) if (ink[r * cols + c]) return true; return false; };
  // The rows of ink between the question and its choices: one band, of two marks.
  let r = Math.ceil((l.t[2] + h) / cell) + 1;
  const end = Math.min(rows, Math.floor((y - h * 0.8) / cell));
  while (r < end && !any(r)) r++;
  let q = r;
  while (q < end && any(q)) q++;
  if (r >= end || q >= end || (q - r) * cell > h * 1.6) return null;
  const on = (c) => { for (let k = r; k < q; k++) if (ink[k * cols + c]) return true; return false; }, marks = [];
  for (let c = c0; c < c1; c++) if (on(c)) { const m = marks.at(-1); if (m && m[1] === c) m[1]++; else marks.push([c, c + 1]); }
  if (marks.length !== 2 || marks.some(([a, b]) => b - a > 2) || (marks[1][0] - marks[0][1]) * cell < h * 0.8) return null;
  return { x: ((marks[0][1] + marks[1][0]) / 2) * cell, y: ((r + q) / 2) * cell, h, room: (marks[1][1] - marks[0][0]) * cell };
}

/** The middle of the empty bracket pair nearest (x, y) within `reach` picture pixels: {x, y, h}, or null. grid: the look's ink. */
export function emptyBrackets(lines, x, y, reach, grid = null) {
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
      if (!/[(（]/.test(c.ch) || (next && next.x - (c.x + c.w) <= c.h * 2.5)) continue;
      // Its other half read as a line of its own: the middle of the two, not one letter after the first (macOS, 2026-12-26).
      const other = lines.filter((l) => l !== line).map((l) => charsOf(l)[0]).filter((o) => o && /[)）]/.test(o.ch) && Math.abs(o.y + o.h / 2 - c.y - c.h / 2) < c.h * 0.6 && o.x > c.x + c.w * 0.5 && o.x - c.x < c.h * 6).sort((p, q) => p.x - q.x)[0];
      if (other) { const l = c.x + c.w / 2, r = other.x + other.w * 0.75; take((l + r) / 2, c.y + c.h / 2, c.h, r - l); continue; }
      const drawn = closingInk(grid, c);
      if (drawn) take(drawn.x, c.y + c.h / 2, c.h, drawn.room); else take(c.x + c.w + c.h, c.y + c.h / 2, c.h);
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
  const ob = read(lines ? emptyBrackets(lines, x, y, reach, grid) : null);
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
 * A choice the planner circled but whose letter it never wrote: the letter goes into the empty brackets of the question
 * just above (Mac m23, 2026-12-25: option B circled, "( )" of question 2 left empty). Items in, items out; nothing
 * changes when a letter text is already there or no empty brackets lie within a few lines above the circle.
 */
export function letterForCircles(items, lines, grid, { toItem, toItemY, fromItem, fromItemY, toSize = toItem }) {
  items = lettersOf(items, lines, grid, { toItem, toItemY, toSize });
  const letters = new Set(items.filter((it) => !it.choice && (it.type ?? "text") === "text" && /^\s*[A-H]\s*$/.test(String(it.text ?? ""))).map((it) => it.text.trim()));
  const extra = [], above = (ls, y) => ls?.filter((l) => l.tokens?.[0]?.[2] < y - 20); // the brackets stand over the choices, at the end of a long line often
  for (const it of items) {
    const at0 = it.choice, m = (at0 || it.type === "circle" && Number.isFinite(it.x) && Number.isFinite(it.y)) && /^\s*[(（]?([A-H])[.．、)）]?\s*$/.exec(String(it.text ?? "")); // choice: choice-answer.js
    if (!m || letters.has(m[1])) continue;
    const cx = at0 ? at0.x : fromItem(it.x), cy = at0 ? at0.y : fromItemY(it.y), up = (b) => b && b.y < cy - 4 && cy - b.y <= (at0 ? 320 : 160);
    const found = bracketSpot(at0 ? above(lines, cy) : lines, grid, cx, cy, at0 ? 1200 : 260, { read: (b) => (up(b) ? b : null), y0: cy - 30, near: 200 }), bare = !found.ob && inkPair(grid, above(lines, cy), cx, cy), { ob, gb } = bare ? { ob: bare } : found, at = up(gb) ? gb : ob;
    if (!at) continue;
    const z = letterSize(ob, gb);
    extra.push({ type: "text", text: m[1], color: "blue", size: toSize(z), x: toItem(at.x - z * 0.34), y: toItemY(at.y - z * 0.6), fixed: true, added: "letter" });
    letters.add(m[1]);
  }
  // Without its brackets on the page an answer stays as the planner gave it.
  // The items after it move up one, and a note's `beside` with them: an arrow whose words had gone to the working was not
  // known for one and stood over the browser's bar (macOS, 2026-12-27).
  const lost = new Set(items.flatMap((it, i) => (it.choice && (letters.has(it.text) || !it.was) ? [i] : [])));
  const kept = items.some((it) => it.choice) ? replaced(items.map((it, i) => (it.choice && !lost.has(i) ? it.was : it)), lost, -1, null) : items;
  return extra.length ? [...kept, ...extra] : kept;
}
import { replaced } from "./data-items.js";
