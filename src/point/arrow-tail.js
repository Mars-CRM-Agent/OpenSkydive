// Where an arrow to printed words starts and ends, in picture pixels. Planners give a tail that lies on the words
// themselves, or on the lines around them: the arrow then covers what it points at, and a short one reads as a stray
// stroke (macOS, 2026-12-25). The tip goes to the edge of the words, and the tail to a side where nothing is printed.
const LONG = 72; // the length of an arrow whose own tail cannot stay

const within = (b, x, y, m = 0) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

/** Of 24 spots along a stroke, how many lie on print; a spot outside the window counts as well. */
function crossed(tail, tip, print, win) {
  let n = 0;
  for (let i = 0; i < 24; i++) {
    const x = tail[0] + ((tip[0] - tail[0]) * i) / 24, y = tail[1] + ((tip[1] - tail[1]) * i) / 24;
    if ((win && !within(win, x, y, -4)) || print.some((b) => within(b, x, y, 2))) n++;
  }
  return n;
}

/**
 * {tail, tip} of an arrow to the words `hit` {x, y, w, h}. tail: the planner's own, or null; at: the spot it pointed at,
 * kept when the words are a whole line of which it meant one place. print: the printed words' boxes; win: the window.
 * own: OpenSkydive's own windows, which lie over the drawing: beside one an arrow is not seen, so it comes from another side.
 */
export function arrowTo(hit, { tail = null, at = null, print = [], win = null, own = [] } = {}) {
  if (own.some((b) => within(b, hit.x + hit.w + LONG / 2, hit.y + hit.h / 2))) { tail = null; at = null; }
  const mx = clamp(at?.[0] ?? hit.x + Math.min(hit.w / 2, 60), hit.x, hit.x + hit.w), my = hit.y + hit.h / 2, d = LONG * 0.7, x1 = hit.x + hit.w, y1 = hit.y + hit.h;
  const tipFrom = (t) => {
    const x = clamp(t[0], hit.x, x1), y = clamp(t[1], hit.y, y1), tx = at && t[1] !== y ? mx : x, len = Math.hypot(tx - t[0], y - t[1]) || 1;
    return [tx - ((tx - t[0]) / len) * 5, y - ((y - t[1]) / len) * 5];
  };
  const beside = (x) => !at || Math.abs(at[0] - x) <= 80;
  const spots = [
    ...(tail && !within(hit, ...tail, 24) ? [tail] : []),
    ...(beside(x1) ? [[x1 + LONG, my]] : []), ...(beside(hit.x) ? [[hit.x - LONG, my], ...(own.length && win && hit.x - win.x > 40 ? [[Math.max(hit.x - LONG, win.x + 8), my]] : [])] : []),
    [mx - d, y1 + d], [mx + d, y1 + d], [mx - d, hit.y - d], [mx + d, hit.y - d],
  ];
  // On a page with no free side a long tail only crosses more lines (Windows, 2026-12-26).
  const best = spots.map((t) => ({ tail: t, tip: tipFrom(t) })).map((a) => ({ ...a, n: crossed(a.tail, a.tip, [...print, ...own], win) })).map((a) => ({ ...a, cost: a.n + (a.n > 6 ? Math.max(0, Math.hypot(a.tip[0] - a.tail[0], a.tip[1] - a.tail[1]) - 2 * LONG) / 36 : 0) })).sort((a, b) => a.cost - b.cost)[0];
  return { tail: best.tail, tip: best.tip };
}

/**
 * An arrow's tail stops at the edge of a note: it ran through the first letters of the words it came from (macOS,
 * 2026-12-26). paths, texts: what is drawn, on the screen; boxOf(text): its box there. The tip stays where it is.
 * figure: items of a figure, whose arrow is the figure's own and not a note's (labels.js moves the whole of it).
 */
export function tailsOffNotes(paths, texts, items, boxOf, k = 1, figure = new Set()) {
  for (const p of paths) {
    if (items[p.item]?.type !== "arrow" || items[p.item].on === "axes" || figure.has(p.item) || p.pts.length !== 2 || p.fill) continue;
    const [tail, tip] = p.pts, len = Math.hypot(tip[0] - tail[0], tip[1] - tail[1]);
    for (const t of texts) {
      if (t.item === p.item || t.q != null) continue;
      const b = boxOf(t), at = (d) => [tail[0] + ((tip[0] - tail[0]) * d) / len, tail[1] + ((tip[1] - tail[1]) * d) / len];
      if (!within(b, ...tail, 4 * k)) continue;
      let d = 0; while (d < len && within(b, ...at(d), 6 * k)) d += k;
      if (len - d >= 20 * k) p.pts = [at(d).map((v) => Math.round(v * 10) / 10), tip];
      break;
    }
  }
}
