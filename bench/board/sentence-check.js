// Two audit checks of a live take (audit.js), in the look picture's pixels:
// - underlineCheck: the key's sentence (answers.json `sentence`: its first words and its last word) is underlined
//   whole, every printed row it spans, and in one colour (English v18 stopped at "patience is", 2026-12-25);
// - cardOnPrint: the result card covers none of the page's printed lines (it sat on question 1, v18).
import { findText } from "../../src/point/snap.js";
import { rowBoxes } from "../../src/point/snap-sentence.js";

const key = (s) => String(s ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");

/** {pass, why, rows: [share of each row underlined], colours} for `want` {from, to}; null when there is no sentence. */
export function underlineCheck(lines, paths, want, look) {
  if (!want) return null;
  // Only the front window's words (snap.js): another app's words beside the page are no row of its sentence.
  const sc = look.display.width / look.image.width, w = look.window && { x0: (look.window.x - look.display.x) / sc, y0: (look.window.y - look.display.y) / sc, x1: (look.window.x + look.window.width - look.display.x) / sc, y1: (look.window.y + look.window.height - look.display.y) / sc };
  const inWin = (t) => !w || (t[1] + t[3] / 2 >= w.x0 && t[1] + t[3] / 2 <= w.x1 && t[2] + t[4] / 2 >= w.y0 && t[2] + t[4] / 2 <= w.y1);
  const flat = lines.flatMap((l) => l.tokens).filter(inWin), hit = findText(lines, want.from)[0];
  const a = hit ? flat.indexOf(hit.lines[0][0]) : -1;
  const b = a < 0 ? -1 : flat.findIndex((t, k) => k > a && key(t[0]) === key(want.to));
  if (a < 0 || b < 0 || b - a > 60) return { pass: false, why: "sentence not found in the page's text", rows: [], colours: [] };
  const s = look.display.width / look.image.width, X = (x) => (x - look.display.x) / s, Y = (y) => (y - look.display.y) / s;
  // A stroke shows half its width past each end point (round caps): a short last row ("food.", Windows v21) read 89%
  // from the centreline while the line on the screen covered the word whole.
  const strokes = paths.filter((p) => p.underline).flatMap((p) => { const c = (p.width ?? 3) / 2 / s; return p.pts.slice(1).map((q, i) => ({ x0: Math.min(X(p.pts[i][0]), X(q[0])) - c, x1: Math.max(X(p.pts[i][0]), X(q[0])) + c, y: (Y(p.pts[i][1]) + Y(q[1])) / 2, color: p.color })); });
  const colours = new Set(), over = [], rows = rowBoxes(flat, [a, b]).map((r) => {
    // Strokes under this row: between its middle and two of its heights below its top.
    const under = strokes.filter((st) => st.y >= r.y + r.h * 0.5 && st.y <= r.y + r.h * 2 && st.x1 > r.x && st.x0 < r.x + r.w);
    under.forEach((st) => colours.add(st.color));
    // A line run on past the sentence into the next words ("food. Now the", Mac m27 english-2).
    const past = Math.max(0, ...under.map((st) => Math.max(st.x1 - (r.x + r.w), r.x - st.x0)));
    if (past > r.h * 1.5) over.push(Math.round(past));
    let covered = 0, edge = r.x;
    for (const st of under.sort((p, q) => p.x0 - q.x0)) { const x0 = Math.max(edge, st.x0), x1 = Math.min(r.x + r.w, st.x1); if (x1 > x0) { covered += x1 - x0; edge = x1; } }
    return Math.round((covered / r.w) * 100) / 100;
  });
  const short = rows.map((c, i) => (c < 0.9 ? `row ${i + 1} ${Math.round(c * 100)}%` : null)).filter(Boolean);
  const why = [...(short.length ? [`main idea not underlined whole: ${short.join(", ")}`] : []), ...(over.length ? [`underline runs past the sentence by ${over.join(", ")} px`] : []), ...(colours.size > 1 ? [`underline in ${colours.size} colours`] : [])];
  return { pass: !why.length, why: why.join("; "), rows, colours: [...colours] };
}

/** The printed lines inside the page window (below its top 40 px) the card covers: their text, [] when none. */
export function cardOnPrint(card, lines, look) {
  if (!card) return null;
  const s = look.display.width / look.image.width, X = (x) => look.display.x + x * s, Y = (y) => look.display.y + y * s;
  const w = look.window;
  return lines.filter((l) => {
    const ts = l.tokens, x0 = X(Math.min(...ts.map((t) => t[1]))), x1 = X(Math.max(...ts.map((t) => t[1] + t[3])));
    const y0 = Y(Math.min(...ts.map((t) => t[2]))), y1 = Y(Math.max(...ts.map((t) => t[2] + t[4])));
    if (w && (x0 < w.x || x1 > w.x + w.width || y0 < w.y + 40 || y1 > w.y + w.height)) return false;
    const ox = Math.min(x1, card.x1) - Math.max(x0, card.x0), oy = Math.min(y1, card.y1) - Math.max(y0, card.y0);
    return ox >= 8 && oy >= (y1 - y0) * 0.4;
  }).map((l) => l.tokens.map((t) => t[0]).join(" ").slice(0, 40));
}
