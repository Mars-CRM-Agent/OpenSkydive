// An answer goes on its own question's blank (docs/screen-board.md): a planner's height on a long page is often a line
// off, and the nearest blank is then the wrong one (Windows, 2026-12-23: 5/6, 4 and 20 each one question up). An
// answer item may name its question (q: "11", as printed); the look's text recognition finds where that question
// starts and where the next one starts, and the answer takes the first blank between them, in reading order.
const num = (l) => /^\s*[(（]?(\d{1,2})\s*[.．、)）]/.exec(l.text.replace(/(\d)\s+(?=[\d.．、)）])/g, "$1"))?.[1] ?? null; // Windows reads "1 1 ."

/** Blanks that belong to a printed line (text on the same row, within a line's height): not a rule of a notification
 * or a window's frame. Returns their indexes in `blanks`. */
export function printedBlanks(lines, blanks, look) {
  if (!lines?.length) return [...blanks.keys()];
  const s = look.display.width / look.image.width, X = (x) => look.display.x + x * s, Y = (y) => look.display.y + y * s;
  const rows = lines.map((l) => { const ts = l.tokens; return { x0: X(Math.min(...ts.map((t) => t[1]))), x1: X(Math.max(...ts.map((t) => t[1] + t[3]))), y0: Y(Math.min(...ts.map((t) => t[2]))), y1: Y(Math.max(...ts.map((t) => t[2] + t[4]))) }; });
  // The question column: from the numbered lines' left edge, as far right and as low as lines that start in it reach.
  const numbered = lines.map((l, i) => (num(l) ? rows[i] : null)).filter(Boolean);
  if (!numbered.length) return [...blanks.keys()].filter((i) => rows.some((r) => Math.abs(blanks[i].y - (r.y0 + r.y1) / 2) <= (r.y1 - r.y0) * 1.2));
  const x0 = Math.min(...numbered.map((r) => r.x0)), top = Math.min(...numbered.map((r) => r.y0)), bottom = Math.max(...numbered.map((r) => r.y1));
  const inCol = rows.filter((r) => r.x0 >= x0 - 12 && r.y0 >= top - 4 && r.y0 <= bottom + 200);
  const x1 = Math.max(...inCol.map((r) => r.x1));
  return [...blanks.keys()].filter((i) => { const b = blanks[i], h = (r) => r.y1 - r.y0;
    if (rows.some((r) => b.y >= r.y0 - 2 && b.y <= r.y1 + h(r) * 0.6 && b.x0 <= r.x1 + h(r) * 3 && b.x1 >= r.x0 - h(r) * 3)) return true;
    // A blank on a line too short to be read ("m = ____"): inside the text column, with print just above and below.
    const near = (r) => b.x0 >= x0 - 4 && b.x1 <= x1 + 4 && Math.abs(b.y - (r.y0 + r.y1) / 2) <= h(r) * 2.5;
    return inCol.some((r) => near(r) && r.y1 < b.y) && inCol.some((r) => near(r) && r.y0 > b.y); });
}

/** For each item with q, the index of its blank in `blanks` (a Map item → index), from the recognized `lines`. */
export function questionBlanks(items, lines, blanks, look) {
  const out = new Map();
  if (!lines?.length || !blanks.length) return out;
  const s = look.display.width / look.image.width, Y = (y) => look.display.y + y * s, X = (x) => look.display.x + x * s;
  const starts = lines.map((l) => ({ n: num(l), x: X(Math.min(...l.tokens.map((t) => t[1]))), top: Y(Math.min(...l.tokens.map((t) => t[2]))), bottom: Y(Math.max(...l.tokens.map((t) => t[2] + t[4]))) }))
    .filter((q) => q.n).sort((a, b) => a.top - b.top);
  const order = printedBlanks(lines, blanks, look).sort((p, q) => (Math.abs(blanks[p].y - blanks[q].y) > 8 ? blanks[p].y - blanks[q].y : blanks[p].x0 - blanks[q].x0));
  const taken = new Set();
  (items ?? []).forEach((it, i) => {
    const q = String(it?.q ?? "").replace(/[^\d]/g, "");
    if (!q) return;
    const k = starts.findIndex((x) => x.n === q);
    if (k < 0) return; // a misread number: no guess (seatOnBlanks then uses the planner's height)
    // From the question's own line to just above the next numbered line (a second answer of the same question
    // ("4: m = ___") takes the next blank).
    const from = starts[k].top - 4, to = k + 1 < starts.length ? starts[k + 1].top - 2 : Infinity;
    const hit = order.find((b) => !taken.has(b) && blanks[b].y >= from && blanks[b].y <= to + 6);
    if (hit === undefined) return;
    taken.add(hit);
    out.set(i, hit);
  });
  return out;
}

/**
 * Answers that name their question but give no x, y are put at that question's blank (in the items' own space:
 * toItem / toItemY map screen points back), so the planner may leave the coordinates to the page. Returns the items.
 */
export function placeByQuestion(items, lines, blanks, look, { toItem, toItemY }) {
  const asked = questionBlanks(items, lines, blanks, look);
  if (!asked.size) return items;
  return items.map((it, i) => {
    if (!asked.has(i) || (Number.isFinite(it.x) && Number.isFinite(it.y))) return it;
    const b = blanks[asked.get(i)];
    return { ...it, x: toItem(b.x0 + 2), y: toItemY(b.y - 22) }; // seatOnBlanks then stands it on the line
  });
}

/**
 * Rules that are print, not blanks: a stroke recognition read as a character ("一" of 一个, a minus, a dash) is thin
 * enough to look like a short blank on a low-resolution screen (Windows at 0.85: "7. 一个三角形" got 70 written at
 * its start). Returns the blanks without them.
 */
export function withoutPrintedStrokes(blanks, lines, look) {
  if (!lines?.length) return blanks;
  const s = look.display.width / look.image.width, X = (x) => look.display.x + x * s, Y = (y) => look.display.y + y * s;
  const strokes = lines.flatMap((l) => l.tokens).flatMap((t) => {
    const cs = [...String(t[0])], w = t[3] / Math.max(1, cs.length);
    // Only a stroke about one character wide: a blank read as "———" or one long "—" is still a blank.
    if (w > t[4] * 1.6) return [];
    return cs.map((c, k) => (/[一\-−–—－]/.test(c) ? { x0: X(t[1] + k * w), x1: X(t[1] + (k + 1) * w), y0: Y(t[2]), y1: Y(t[2] + t[4]) } : null)).filter(Boolean);
  });
  // A rule across recognized words, above their last quarter, is print too: "= 35°" read as a short blank (Windows, 2026-12-24)
  // got 55 written on it instead of on the blank after 余角是. A real blank runs under or between the words.
  const words = lines.flatMap((l) => l.tokens).map((t) => ({ x0: X(t[1]), x1: X(t[1] + t[3]), y0: Y(t[2]), y1: Y(t[2] + t[4]) }));
  const inWords = (b) => words.filter((w) => b.y > w.y0 - 2 && b.y < w.y1 - (w.y1 - w.y0) * 0.25)
    .reduce((n, w) => n + Math.max(0, Math.min(b.x1, w.x1) - Math.max(b.x0, w.x0)), 0) >= (b.x1 - b.x0) * 0.5;
  return blanks.filter((b) => !inWords(b) && !strokes.some((c) => b.y >= c.y0 - 2 && b.y <= c.y1 + 2 && Math.min(b.x1, c.x1) - Math.max(b.x0, c.x0) >= (b.x1 - b.x0) * 0.6));
}
