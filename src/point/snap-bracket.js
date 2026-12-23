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
