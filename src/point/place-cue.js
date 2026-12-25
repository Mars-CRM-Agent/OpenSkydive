// An answer goes on the blank its printed cue names: a fill-in exercise prints the base word after each blank,
// "____ (water)", and the answer is a form of it ("watered"). The planner's height for an answer is sometimes a line
// off; the nearest blank is then the next one's (Mac m28 english-3, 2026-12-25: watered on (big)'s blank, bigger on
// (important)'s, and "the most important" dropped for want of a blank). An answer whose words match exactly one
// blank's cue, and that blank's cue no other answer, is moved to it; anything ambiguous keeps the planner's place.

const CUE = /^[(（]([A-Za-z]{2,})[)）]/;

/** A cue's stem: "big" matches "bigger", "write" "writing", "happy" "happier" (a final e or y dropped past three letters). */
const stem = (w) => (w.length > 3 ? w.replace(/[ey]$/, "") : w);

/** The cue printed right after each blank, by blank index (screen coordinates; tokens in picture pixels). */
export function blankCues(lines, blanks, look) {
  const out = new Map();
  if (!lines?.length) return out;
  const s = look.display.width / look.image.width, X = (x) => look.display.x + x * s, Y = (y) => look.display.y + y * s;
  const tokens = lines.flatMap((l) => l.tokens ?? []);
  blanks.forEach((b, i) => {
    // Words on the blank's row (the rule sits at the words' foot), starting just past its right end.
    const row = tokens.filter((t) => Math.abs(Y(t[2] + t[4] / 2) - (b.y - (t[4] * s) / 2)) <= t[4] * s && X(t[1]) >= b.x1 - 6 * s && X(t[1]) <= b.x1 + 60 * s);
    const text = row.sort((p, q) => p[1] - q[1]).map((t) => String(t[0])).join("").replace(/\s+/g, "");
    const m = CUE.exec(text);
    if (m) out.set(i, m[1].toLowerCase());
  });
  return out;
}

/** Text answers (no question number) moved to the blank whose cue they are a form of. Returns the items. */
export function placeByCue(items, lines, blanks, look, { toItem, toItemY }) {
  const cues = blankCues(lines, blanks, look);
  if (!cues.size) return items;
  const fits = (it) => {
    const words = String(it.text ?? "").toLowerCase().split(/[^a-z]+/).filter(Boolean);
    return [...cues].filter(([, c]) => words.some((w) => w.startsWith(stem(c)) && w.length <= c.length + 5)).map(([b]) => b);
  };
  const pick = new Map(), claims = new Map();
  items.forEach((it, i) => {
    if ((it.type ?? "text") !== "text" || it.q || !it.text) return;
    const hits = fits(it);
    if (hits.length !== 1) return;
    pick.set(i, hits[0]);
    claims.set(hits[0], (claims.get(hits[0]) ?? 0) + 1);
  });
  return items.map((it, i) => {
    const b = pick.get(i);
    if (b === undefined || claims.get(b) !== 1) return it;
    return { ...it, x: toItem(blanks[b].x0 + 2), y: toItemY(blanks[b].y - 22) }; // seatOnBlanks then stands it on the line
  });
}
