// An answer goes on its own question's blank (docs/screen-board.md): a planner's height on a long page is often a line
// off, and the nearest blank is then the wrong one (Windows, 2026-12-23: 5/6, 4 and 20 each one question up). An
// answer item may name its question (q: "11", as printed); the look's text recognition finds where that question
// starts and where the next one starts, and the answer takes the first blank between them, in reading order.
const num = (l) => /^\s*[(（]?(\d{1,2})\s*[.．、)）]/.exec(l.text.replace(/(\d)\s+(?=[\d.．、)）])/g, "$1"))?.[1] ?? null; // Windows reads "1 1 ."

/** For each item with q, the index of its blank in `blanks` (a Map item → index), from the recognized `lines`. */
export function questionBlanks(items, lines, blanks, look) {
  const out = new Map();
  if (!lines?.length || !blanks.length) return out;
  const s = look.display.width / look.image.width, Y = (y) => look.display.y + y * s, X = (x) => look.display.x + x * s;
  const starts = lines.map((l) => ({ n: num(l), x: X(Math.min(...l.tokens.map((t) => t[1]))), top: Y(Math.min(...l.tokens.map((t) => t[2]))), bottom: Y(Math.max(...l.tokens.map((t) => t[2] + t[4]))) }))
    .filter((q) => q.n).sort((a, b) => a.top - b.top);
  const order = [...blanks.keys()].sort((p, q) => (Math.abs(blanks[p].y - blanks[q].y) > 8 ? blanks[p].y - blanks[q].y : blanks[p].x0 - blanks[q].x0));
  const taken = new Set();
  (items ?? []).forEach((it, i) => {
    const q = String(it?.q ?? "").replace(/[^\d]/g, "");
    if (!q) return;
    const k = starts.findIndex((x) => x.n === q);
    if (k < 0) return;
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
