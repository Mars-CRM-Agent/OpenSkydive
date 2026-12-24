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

/** The middle of the empty bracket pair nearest (x, y) within `reach` picture pixels: {x, y, h}, or null. */
export function emptyBrackets(lines, x, y, reach) {
  let best = null;
  const take = (mx, my, h) => { const d = Math.hypot(mx - x, my - y); if (d <= reach && (!best || d < best.d)) best = { x: mx, y: my, h, d }; };
  for (const line of lines) {
    // A pair read as one piece with its inside ("（）" 57 px wide, or "是（　）"): characters before it are about as
    // wide as the line is high, the brackets themselves about half that.
    for (const t of line.tokens) {
      const text = String(t[0]), m = /[(（]\s*[)）]/.exec(text);
      if (!m) continue;
      const cs = [...text], at = [...text.slice(0, m.index)].length, after = cs.length - at - [...m[0]].length, cw = Math.min(t[4], t[3] / cs.length);
      const x0 = t[1] + at * cw, x1 = t[1] + t[3] - after * cw;
      if (x1 - x0 - cw >= t[4] * 0.8) take((x0 + x1) / 2, t[2] + t[4] / 2, t[4]);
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
      take(mx, my, a.h);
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
      let paper = true;
      for (let c = a + 1; c < b; c++) paper = paper && lum[r * cols + c] > 150;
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
      if (d <= reach && (!best || d < best.d)) best = { x: mx, y: my, h: wh ? Math.max(cell * 1.2, bottom - top) : cell * 1.4, d };
    }
  }
  return best;
}
