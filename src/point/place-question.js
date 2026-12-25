// An answer goes on its own question's blank (docs/screen-board.md): a planner's height on a long page is often a line
// off, and the nearest blank is then the wrong one (Windows, 2026-12-23: 5/6, 4 and 20 each one question up). An
// answer item may name its question (q: "11", as printed); the look's text recognition finds where that question
// starts and where the next one starts, and the answer takes the first blank between them, in reading order.
const num = (l) => /^\s*[(（]?(\d{1,2})\s*[.．、)）]/.exec(l.text.replace(/(\d)\s+(?=[\d.．、)）])/g, "$1"))?.[1] ?? null; // Windows reads "1 1 ."

/** Blanks that belong to a printed line (text on the same row, within a line's height): not a rule of a notification
 * or a window's frame. Returns their indexes in `blanks`. */
/** Each recognized line's box in global coordinates. */
export function lineBoxes(lines, look) {
  const s = look.display.width / look.image.width, X = (x) => look.display.x + x * s, Y = (y) => look.display.y + y * s;
  return lines.map((l) => { const ts = l.tokens; return { x0: X(Math.min(...ts.map((t) => t[1]))), x1: X(Math.max(...ts.map((t) => t[1] + t[3]))), y0: Y(Math.min(...ts.map((t) => t[2]))), y1: Y(Math.max(...ts.map((t) => t[2] + t[4]))) }; });
}

export function printedBlanks(lines, blanks, look) {
  if (!lines?.length) return [...blanks.keys()];
  const rows = lineBoxes(lines, look);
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

/**
 * For each item with q, the index of its blank in `blanks` (a Map item → index), by question number only, never by
 * the order the answers come in (Windows v17, 2026-12-25: the recognizer read "10." without the rest of its line and
 * missed "8.", "11." and "16."; answers then took the next question's blank, five in a row).
 * 1. A recognized number: the blanks from its line down to the next question's line; one on its own row first, then
 *    one tied to a printed line, then any right of the number (a line whose words were not read). When the next
 *    number down is not the next question (one was not recognized), only its own row and the line under it count.
 * 2. A number not recognized: the questions between two placed ones share the blanks between theirs, in order, only
 *    when there are exactly as many blanks as answers. Otherwise none: the planner's own place stands.
 * An answer whose blank is not found (cut off by the window) gets none, and no other question's blank either.
 */
export function questionBlanks(items, lines, blanks, look) {
  const out = new Map();
  if (!lines?.length || !blanks.length) return out;
  const s = look.display.width / look.image.width, Y = (y) => look.display.y + y * s, X = (x) => look.display.x + x * s;
  const starts = lines.map((l) => ({ n: num(l), x: X(Math.min(...l.tokens.map((t) => t[1]))), top: Y(Math.min(...l.tokens.map((t) => t[2]))), bottom: Y(Math.max(...l.tokens.map((t) => t[2] + t[4]))) }))
    .filter((q) => q.n).sort((a, b) => a.top - b.top);
  const before = (p, q) => (Math.abs(blanks[p].y - blanks[q].y) > 8 ? blanks[p].y - blanks[q].y : blanks[p].x0 - blanks[q].x0);
  const all = [...blanks.keys()].sort(before), printed = new Set(printedBlanks(lines, blanks, look));
  const col = starts.length ? Math.min(...starts.map((q) => q.x)) - 12 : -Infinity, top = starts.length ? starts[0].top - 4 : -Infinity;
  const taken = new Set(), qOf = (it) => String(it?.q ?? "").replace(/[^\d]/g, ""), left = [];
  (items ?? []).forEach((it, i) => {
    const q = qOf(it);
    if (!q) return;
    const k = starts.findIndex((x) => x.n === q);
    if (k < 0) { left.push(i); return; }
    const st = starts[k], h = Math.max(8, st.bottom - st.top), next = starts[k + 1];
    const to = next && Number(next.n) === Number(q) + 1 ? next.top - 2 + 6 : st.bottom + h * 1.6;
    const free = all.filter((b) => !taken.has(b) && blanks[b].y >= st.top - 4 && blanks[b].y <= to && blanks[b].x0 >= st.x);
    const hit = free.find((b) => blanks[b].y <= st.bottom + h * 0.9) ?? free.find((b) => printed.has(b)) ?? free[0];
    if (hit === undefined) return;
    taken.add(hit);
    out.set(i, hit);
  });
  // Unrecognized numbers, by the gaps between placed questions.
  const placed = [...out].map(([i, b]) => ({ q: Number(qOf(items[i])), r: all.indexOf(b) })).sort((a, b) => a.q - b.q || a.r - b.r);
  const gaps = new Map();
  for (const i of left) {
    const q = Number(qOf(items[i])), lo = placed.filter((p) => p.q < q).at(-1), hi = placed.find((p) => p.q > q), key = `${lo?.q}-${hi?.q}`;
    if (!gaps.has(key)) gaps.set(key, { lo: lo?.r ?? -1, hi: hi?.r ?? Infinity, items: [] });
    gaps.get(key).items.push(i);
  }
  for (const g of gaps.values()) {
    const free = all.filter((b, r) => !taken.has(b) && r > g.lo && r < g.hi && blanks[b].x0 >= col && blanks[b].y >= top);
    if (free.length !== g.items.length) continue;
    g.items.sort((a, b) => Number(qOf(items[a])) - Number(qOf(items[b])) || a - b).forEach((i, n) => { taken.add(free[n]); out.set(i, free[n]); });
  }
  return out;
}

/**
 * Answers that name their question but give no x, y are put at that question's blank (in the items' own space:
 * toItem / toItemY map screen points back), so the planner may leave the coordinates to the page. Returns the items.
 */
export function placeByQuestion(items, lines, blanks, look, { toItem, toItemY }) {
  const asked = questionBlanks(items, lines, blanks, look);
  if (!asked.size) return items;
  const group = groupedAnswers(items, asked, blanks);
  return items.map((it, i) => {
    if (!asked.has(i) || (Number.isFinite(it.x) && Number.isFinite(it.y) && !group.has(i))) return it;
    const b = blanks[group.get(i) ?? asked.get(i)];
    return { ...it, x: toItem(b.x0 + 2), y: toItemY(b.y - 22) }; // seatOnBlanks then stands it on the line
  });
}

/**
 * Two or more answers to one question (4. "the other root is ____, m = ____"), each with its blank found: they take
 * those blanks in reading order, the answers in the order of their own places, even when the planner gave x, y. Its
 * height is often a line off, and the nearest blank then put "4" on m's blank and pushed "-4" into the margin (Mac
 * m29, 2026-12-25). Returns a Map item → blank index.
 */
function groupedAnswers(items, asked, blanks) {
  const out = new Map(), byQ = new Map();
  for (const i of asked.keys()) { const q = String(items[i].q).replace(/[^\d]/g, ""); byQ.set(q, [...(byQ.get(q) ?? []), i]); }
  for (const ids of byQ.values()) {
    if (ids.length < 2 || !ids.every((i) => Number.isFinite(items[i].x) && Number.isFinite(items[i].y))) continue;
    const row = (a, b) => (Math.abs(a.y - b.y) > 8 ? a.y - b.y : a.x - b.x);
    const bs = ids.map((i) => asked.get(i)).sort((p, q) => row({ x: blanks[p].x0, y: blanks[p].y }, { x: blanks[q].x0, y: blanks[q].y }));
    [...ids].sort((a, b) => row(items[a], items[b])).forEach((i, n) => out.set(i, bs[n]));
  }
  return out;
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
  // ... unless the recognizer read the blank itself: a dash token at the rule's left end, the rule three times as wide
  // (Mac English page, 2026-12-25: "were ____ (big)" read as "-" plus a "（big）" box reaching back over the blank, and
  // "bigger" found no blank and was moved off the page).
  // "一" too: the Mac reader read the left end of "were ____ (big)" as 一 (m26, 2026-12-25).
  // A token that only starts with the dash counts by that part: the Mac reader joined "为 ____，m =" into "—、m="
  // (m29, 2026-12-25), and the other root's blank was dropped, so its answer took m's blank.
  const dashes = lines.flatMap((l) => l.tokens).flatMap((t) => {
    const cs = [...String(t[0])], n = /^[-_—–−－一]+/.exec(String(t[0]))?.[0].length ?? 0;
    return n ? [{ x0: X(t[1]), x1: X(t[1] + (t[3] * n) / cs.length), y0: Y(t[2]), y1: Y(t[2] + t[4]) }] : [];
  });
  const read = (b) => dashes.some((d) => Math.abs(d.x0 - b.x0) <= d.y1 - d.y0 && b.y > d.y0 - 4 && b.y < d.y1 + 4 && b.x1 - b.x0 >= 3 * (d.x1 - d.x0));
  return blanks.filter((b) => !(inWords(b) && !read(b)) && !strokes.some((c) => b.y >= c.y0 - 2 && b.y <= c.y1 + 2 && Math.min(b.x1, c.x1) - Math.max(b.x0, c.x0) >= (b.x1 - b.x0) * 0.6));
}
