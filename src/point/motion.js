// Did the page move between the picture a planner read and the moment its marks are drawn? A model turn takes seconds;
// a page scrolled or a window dragged meanwhile puts every coordinate on the wrong print. Each look keeps a small
// signature of its front window (edge strength per picture row, in vertical bands), and two signatures tell how far
// each band moved. Bands are compared on their own, because a chat scrolls while the list beside it stands still.
export const BANDS = 8;
const STILL = 0.72, MOVED = 0.62, QUIET = 0.6; // match scores; mean edge strength under which a band shows nothing

/** Edge strength of the window {x, y, w, h} of a decoded picture: {rows, h, w, data: rows * BANDS}. */
export function signature(img, win) {
  const w = win ?? { x: 0, y: 0, w: img.width, h: img.height };
  const x0 = Math.max(0, Math.round(w.x)), y0 = Math.max(0, Math.round(w.y)), x1 = Math.min(img.width, Math.round(w.x + w.w)), y1 = Math.min(img.height, Math.round(w.y + w.h));
  const cols = x1 - x0, rows = y1 - y0;
  if (cols < BANDS * 4 || rows < 40) return null;
  const data = new Float32Array(rows * BANDS), d = img.data, step = cols / BANDS;
  for (let r = 0; r < rows; r++) for (let b = 0; b < BANDS; b++) {
    const from = x0 + Math.floor(b * step), to = Math.min(x1 - 1, x0 + Math.floor((b + 1) * step));
    let sum = 0;
    for (let x = from; x < to; x++) { const i = ((y0 + r) * img.width + x) * 4; sum += Math.abs(d[i + 1] - d[i + 5]); }
    data[r * BANDS + b] = sum / Math.max(1, to - from);
  }
  return { rows, w: cols, x: x0, y: y0, data };
}

// How alike band b of two signatures is with the first moved down by dy rows (0-1). skip(row): rows of the second to leave out.
function alike(a, c, b, dy, skip) {
  let diff = 0, all = 0;
  for (let r = Math.max(0, -dy); r < Math.min(a.rows, c.rows - dy); r++) {
    if (skip?.(r + dy, b)) continue;
    const p = a.data[r * BANDS + b], q = c.data[(r + dy) * BANDS + b];
    diff += Math.abs(p - q); all += p + q;
  }
  return all > 0 ? 1 - diff / all : 0;
}
const mean = (s, b, skip) => { let n = 0, k = 0; for (let r = 0; r < s.rows; r++) if (!skip?.(r, b)) { n += s.data[r * BANDS + b]; k++; } return k ? n / k : 0; };

/**
 * Per band: 0 (still), a number of picture rows (moved down by that), or null (another page). quiet bands take the
 * nearest band's answer. drawn: boxes {x0, y0, x1, y1} in picture pixels that OpenSkydive itself drew since.
 */
export function motionBetween(a, c, drawn = []) {
  if (!a || !c || Math.abs(a.w - c.w) > 4) return null;
  const step = c.w / BANDS;
  const hid = drawn.length ? new Uint8Array(c.rows * BANDS) : null, skip = hid && ((r, b) => hid[r * BANDS + b] === 1);
  for (const q of drawn) for (let b = 0; b < BANDS; b++) if (q.x1 >= c.x + b * step && q.x0 <= c.x + (b + 1) * step) {
    for (let r = Math.max(0, Math.ceil(q.y0 - c.y)); r < c.rows && r + c.y <= q.y1; r++) hid[r * BANDS + b] = 1;
  }
  const reach = Math.floor(a.rows * 0.7), sums = new Float64Array(2 * reach + 1), scores = [];
  const out = Array.from({ length: BANDS }, (_, b) => {
    if (mean(a, b, skip) < QUIET && mean(c, b, skip) < QUIET) return undefined; // also a band the drawing hides whole
    if (alike(a, c, b, 0, skip) >= STILL) return 0;
    const s = scores[b] = Float64Array.from(sums, (_, i) => alike(a, c, b, i - reach, skip));
    const top = s.reduce((n, v) => Math.max(n, v), 0);
    if (top < MOVED) return null;
    s.forEach((v, i) => { sums[i] += v; });
    return s.indexOf(top) - reach;
  });
  // Rows of a table look alike, so one band may match several rows off: where the bands' shared shift fits it too, that is it.
  const shared = sums.reduce((n, v, i) => (v > sums[n] ? i : n), 0);
  out.forEach((v, b) => { if (v && scores[b][shared] >= MOVED) out[b] = shared - reach; });
  if (out.every((v) => v === undefined)) return out.map(() => 0);
  return out.map((v, b) => {
    if (v !== undefined) return v;
    for (let k = 1; k < BANDS; k++) for (const o of [out[b - k], out[b + k]]) if (o !== undefined) return o;
    return 0;
  });
}
