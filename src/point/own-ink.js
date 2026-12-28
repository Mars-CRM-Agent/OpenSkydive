// What OpenSkydive drew earlier in a run is on every later picture of the screen. Read as the page's own print, a graph's
// curve made the same graph, sent again, "cover print", and the box round the whole curve hid the page from the check for
// scrolling, which then found "the screen changed": right graphs ended as not finished, two runs of six (macOS, 2026-12-27).
import { textWidth } from "./board.js";
import { emptyAreas } from "./look.js";
import { motionBetween } from "./motion.js";
import { withoutTokens } from "./own-windows.js";

const LAYERS = ["ink", "lum", "inkY", "inkH", "inkL", "inkR"], ROOM = 6; // picture pixels round a stroke: its halo

/** The places a board's strokes and words take, as small boxes {x0, y0, x1, y1} in the look's picture. */
export function marksOf(look, { paths = [], texts = [] }) {
  const d = look.display, s = d.width / look.image.width, piece = 15, out = [];
  const add = (x0, y0, x1, y1, m) => out.push({ x0: (x0 - d.x) / s - m, y0: (y0 - d.y) / s - m, x1: (x1 - d.x) / s + m, y1: (y1 - d.y) / s + m });
  for (const p of paths) {
    const xs = p.pts.map((q) => q[0]), ys = p.pts.map((q) => q[1]), m = ROOM + (p.width ?? 0) / 2 / s;
    if (p.fill || p.pts.length < 2) { add(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), m); continue; }
    const pts = p.closed ? [...p.pts, p.pts[0]] : p.pts;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.ceil(Math.min(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / s / piece));
      for (let k = 0; k < n; k++) {
        const at = (j, v) => a[v] + ((b[v] - a[v]) * j) / n, u = [at(k, 0), at(k + 1, 0)], w = [at(k, 1), at(k + 1, 1)];
        add(Math.min(...u), Math.min(...w), Math.max(...u), Math.max(...w), m);
      }
    }
  }
  for (const t of texts) t.lines.forEach((l, i) => add(t.x, t.y + i * t.size * 1.3, t.x + textWidth(l, t.size), t.y + (i + 1) * t.size * 1.3, ROOM));
  return out;
}

/** Notes what is on the screen after a drawing: state.shown {at, look, marks}. kept: the drawing before it stays as well. */
export function noteShown(state, look, board, kept) {
  if (!look) return;
  look.drawn = [...(kept ? state?.shown?.marks ?? [] : []), ...marksOf(look, board)];
  if (state) state.shown = { at: Date.now(), look, marks: look.drawn };
}

/**
 * A look taken after that drawing, with the page under it as it was before: only while the page stands still. Print that was
 * under the drawing stays print, so words that really cover it are still named.
 */
export function withoutOwnInk(look, shown) {
  const was = shown?.look, g = look?.grid, w = was?.grid;
  if (!g || !w || look === was || look.at < shown.at || look.cleaned === shown) return look;
  const same = g.cols === w.cols && g.rows === w.rows && was.display.x === look.display.x && was.display.y === look.display.y && (was.window?.id ?? null) === (look.window?.id ?? null)
    && ["x", "y", "w", "h"].every((k) => was.windowImg?.[k] === look.windowImg?.[k]);
  if (!same || !motionBetween(was.sig, look.sig, shown.marks)?.every((v) => v === 0)) return look;
  look.cleaned = shown;
  look.drawn = shown.marks;
  for (const b of shown.marks) for (let r = Math.max(0, Math.floor(b.y0 / g.cell)); r < Math.min(g.rows, Math.ceil(b.y1 / g.cell)); r++) {
    for (let c = Math.max(0, Math.floor(b.x0 / g.cell)); c < Math.min(g.cols, Math.ceil(b.x1 / g.cell)); c++) for (const k of LAYERS) if (g[k] && w[k]) g[k][r * g.cols + c] = w[k][r * g.cols + c];
  }
  look.empty = emptyAreas(g);
  // Its own words, read there: gone, unless something was printed on the spot before.
  const own = ([, x, y, tw, th]) => shown.marks.some((b) => x + tw / 2 > b.x0 && x + tw / 2 < b.x1 && y + th / 2 > b.y0 && y + th / 2 < b.y1) && !printed(w, x, y, tw, th);
  const words = look.words, clean = (p) => (p?.then ? p.then((lines) => withoutTokens(lines, own)) : p);
  if (look.ocr) look.ocr = clean(look.ocr);
  else if (words) look.words = () => (look.ocr ??= clean(words()));
  return look;
}

// Did the grid hold print in this box of picture pixels?
function printed(g, x, y, w, h) {
  let n = 0, ink = 0;
  for (let r = Math.max(0, Math.floor(y / g.cell)); r < Math.min(g.rows, Math.ceil((y + h) / g.cell)); r++) for (let c = Math.max(0, Math.floor(x / g.cell)); c < Math.min(g.cols, Math.ceil((x + w) / g.cell)); c++) { n++; ink += g.ink[r * g.cols + c]; }
  return n > 0 && ink / n > 0.3;
}
