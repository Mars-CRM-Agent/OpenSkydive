// Which picture a planner's item coordinates belong to. A run may read a look (the whole display, 1600 px wide) or an
// app's window (observe: up to 1280 px wide, or the full frame when its text lines quote frame pixels). Items were
// always read as the last look's pixels, up to 30 minutes old and from an earlier run: a box round a chat message read
// from the window's picture was drawn 1.6 times too far right and down, or below the screen (macOS, 2026-12-25).
// A picture is {kind: "look", look} or {kind: "window", app, width, height, frame, norm, look}: frame is the window in screen
// coordinates when the picture was taken, look a look taken with it.
import { BANDS, motionBetween } from "./motion.js";

const fin = Number.isFinite;
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);

/** Items with every coordinate through fx, fy (points) and k (lengths); items on axes keep their maths units. */
export function mapItems(items, { fx, fy, k = 1, ky = k }) {
  return items.map((it) => {
    if (!it || typeof it !== "object" || it.on === "axes") return it;
    const out = { ...it }, p = (q) => (pair(q) ? [fx(q[0], q[1]), fy(q[0], q[1])] : q);
    if (fin(it.x) && fin(it.y)) { out.x = fx(it.x, it.y); out.y = fy(it.x, it.y); }
    for (const key of ["from", "to"]) if (it[key]) out[key] = p(it[key]);
    if (Array.isArray(it.points)) out.points = it.points.map(p);
    if (k !== 1) for (const key of ["w", "r", "rx", "unit", "size"]) if (fin(it[key])) out[key] = it[key] * k;
    if (ky !== 1) for (const key of ["h", "ry"]) if (fin(it[key])) out[key] = it[key] * ky;
    return out;
  });
}

/** Items read from a window's picture, in the look's item space (its pixels, or its 0-1000 grid). */
export function fromWindow(items, pic, look) {
  const w = pic.norm ? 1000 : pic.width, h = pic.norm ? 1000 : pic.height, f = pic.frame, d = look.display;
  const nx = look.norm ? 1000 / look.image.width : 1, ny = look.norm ? 1000 / look.image.height : 1, s = look.image.width / d.width;
  const kx = (f.width / w) * s * nx, ky = (f.height / h) * s * ny;
  const out = mapItems(items, { fx: (x) => (f.x - d.x) * s * nx + x * kx, fy: (_, y) => (f.y - d.y) * s * ny + y * ky, k: kx, ky });
  // The letters' size and the unit of axes are in the picture's pixels.
  const px = (it, was, key) => (fin(was?.[key]) && it.on !== "axes" ? { [key]: was[key] * (f.width / pic.width) * s } : {});
  return pic.norm !== "live" ? out : out.map((it, i) => (it && typeof it === "object" ? { ...it, ...px(it, items[i], "size"), ...px(it, items[i], "unit") } : it));
}

/** Does the look show the place a window's picture was taken from? (another display does not) */
export const shows = (look, frame) => {
  const d = look?.display, x = frame.x + frame.width / 2, y = frame.y + frame.height / 2;
  return !!d && x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height;
};

/**
 * Items placed on the look `was`, moved to where that content is on the look `now`: with the window, and with what
 * scrolled inside it. Returns {items, moved, lost}: lost, the indexes of items whose content is no longer found.
 */
export function follow(items, was, now) {
  const a = was.windowImg, b = now.windowImg, same = was.image.width === now.image.width && was.display.x === now.display.x && was.display.y === now.display.y;
  const all = items.map((_, i) => i);
  if (!same || (was.window?.id ?? null) !== (now.window?.id ?? null)) return { items, moved: false, lost: all };
  const nx = now.norm ? 1000 / now.image.width : 1, ny = now.norm ? 1000 / now.image.height : 1;
  const wx = a && b ? b.x - a.x : 0, wy = a && b ? b.y - a.y : 0;
  const shift = motionBetween(was.sig, now.sig, now === was ? [] : (was.drawn ?? []));
  if (!shift) return { items, moved: false, lost: all };
  const lost = [];
  let moved = false;
  const out = items.map((it, i) => {
    const q = fin(it?.x) && fin(it?.y) ? [it.x + (fin(it.w) ? it.w / 2 : 0), it.y] : pair(it?.from) && pair(it?.to) ? [(it.from[0] + it.to[0]) / 2, it.from[1]] : it?.points?.find(pair);
    if (!q || it.on === "axes") return it;
    const px = q[0] / nx, inside = !a || (px >= a.x && px <= a.x + a.w && q[1] / ny >= a.y && q[1] / ny <= a.y + a.h);
    const dy = inside ? shift[Math.min(BANDS - 1, Math.max(0, Math.floor(((px - was.sig.x) / was.sig.w) * BANDS)))] : 0;
    if (dy === null) { lost.push(i); return it; }
    const mx = inside ? wx * nx : 0, my = inside ? (wy + dy) * ny : 0;
    if (!mx && !my) return it;
    moved = true;
    return mapItems([it], { fx: (x) => x + mx, fy: (_, y) => y + my })[0];
  });
  return { items: out, moved, lost };
}

/** The indexes of items that lie outside the look's picture: wholly, or by more than half. */
const sizeOf = (look) => (look.norm ? [1000, 1000] : [look.image.width, look.image.height]);

/**
 * Arrows with their tail on the screen: a tip near an edge is what the arrow means, and its tail turns to the other side.
 * A tail made up for an arrow given as one spot ran off the screen, the call was sent back, and the run went silent (macOS, 2026-12-26).
 */
export function tailsIn(items, look) {
  const size = sizeOf(look), inside = (p) => p.every((v, i) => v >= 0 && v <= size[i]);
  return items.map((it) => {
    if (it?.type !== "arrow" || it.on === "axes" || !pair(it.from) || !pair(it.to) || !inside(it.to) || inside(it.from)) return it;
    return { ...it, from: it.from.map((v, i) => (v >= 0 && v <= size[i] ? v : Math.min(Math.max(2 * it.to[i] - v, 0), size[i]))) };
  });
}

export function outside(items, look) {
  const [W, H] = sizeOf(look), out = [];
  items.forEach((it, i) => {
    if (!it || it.on === "axes") return;
    const pts = [...(fin(it.x) && fin(it.y) ? [[it.x, it.y], ...(it.type === "rect" && fin(it.w) && fin(it.h) ? [[it.x + it.w, it.y + it.h]] : [])] : []), ...[it.from, it.to].filter(pair), ...(Array.isArray(it.points) ? it.points.filter(pair) : [])];
    if (!pts.length) return;
    const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
    const over = (a, b, n) => (b - a > 0 ? (Math.max(0, -a) + Math.max(0, b - n)) / (b - a) : a < 0 || a > n ? 1 : 0);
    if (Math.max(over(x0, x1, W), over(y0, y1, H)) > 0.5) out.push(i);
  });
  return out;
}
