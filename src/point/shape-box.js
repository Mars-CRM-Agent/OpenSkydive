// A box or ring for a thing that is not print (a balloon, a button, a logo) goes round the whole of it. The planner's
// middle is on the thing, its size is not: a ring without a radius was drawn inside a balloon, and a box cut its top off
// (macOS, 2026-12-26). The thing is the one-colour shape under the mark; a photo has none, and the mark stays as it is.
import { decodePng } from "../executor/native/png.js";
import { marksPage } from "./page-mark.js";
import { findText } from "./snap.js";

const fin = Number.isFinite;
const TOLERANCE = 36, SMALL = 28, PAD = 6; // colour steps of 255; picture pixels
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The one-colour shape at a picture pixel: {x, y, w, h, area}, or null when it is small, reaches the frame or is most of it. */
export function shapeAt(img, sx, sy, frame) {
  const x0 = Math.max(0, Math.floor(frame.x)), y0 = Math.max(0, Math.floor(frame.y)), x1 = Math.min(img.width, Math.ceil(frame.x + frame.w)), y1 = Math.min(img.height, Math.ceil(frame.y + frame.h));
  sx = Math.round(sx); sy = Math.round(sy);
  if (sx <= x0 || sy <= y0 || sx >= x1 - 1 || sy >= y1 - 1) return null;
  const { data, width } = img, n = data.length / (img.width * img.height), s = (sy * width + sx) * n, most = 0.25 * (x1 - x0) * (y1 - y0);
  const like = (p) => Math.abs(data[p] - data[s]) <= TOLERANCE && Math.abs(data[p + 1] - data[s + 1]) <= TOLERANCE && Math.abs(data[p + 2] - data[s + 2]) <= TOLERANCE;
  const seen = new Uint8Array(img.width * img.height), todo = [sy * width + sx];
  let l = sx, r = sx, t = sy, b = sy, area = 0;
  seen[todo[0]] = 1;
  while (todo.length) {
    const i = todo.pop(), x = i % width, y = (i - x) / width;
    if (x <= x0 || y <= y0 || x >= x1 - 1 || y >= y1 - 1 || ++area > most) return null;
    l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
    for (const j of [i - 1, i + 1, i - width, i + width]) if (!seen[j] && like(j * n)) { seen[j] = 1; todo.push(j); }
  }
  const box = { x: l, y: t, w: r - l + 1, h: b - t + 1, area };
  return Math.min(box.w, box.h) >= SMALL && area >= 0.5 * box.w * box.h ? box : null;
}

/**
 * items with each box and ring that names no print put round the shape it lies on. look: the picture they are drawn
 * on; words: its printed lines; to / from convert between picture pixels and the items' space. Only in a run asked, in
 * the words said, to mark something on the page.
 */
export function aroundShapes(items, { look, words, said, toX = (v) => v, toY = toX, fromX = (v) => v, fromY = fromX }) {
  if (!Array.isArray(items) || !look?.png || !marksPage(said)) return items;
  let img = null;
  const print = (words ?? []).flatMap((l) => l.tokens ?? []).map(([, x, y, w, h]) => ({ x, y, w, h })), frame = look.windowImg ?? { x: 0, y: 0, w: look.image.width, h: look.image.height };
  // The thing a lone note is about lies under it or next to it. The note keeps off it (off, in picture pixels): one flat
  // colour without print looked like free paper, and the words were set on the balloon. On it, they move to its right.
  const besideShape = (it) => {
    try { img ??= decodePng(look.png); } catch { return it; }
    const x = fromX(it.x), y = fromY(it.y) + 8, near = [[0, 0], [-14, 0], [20, 0], [-40, 0], [-80, 0], [60, 0], [120, 0], [0, 50], [0, -50]];
    const shape = near.map(([a, b]) => shapeAt(img, x + a, y + b, frame)).find((q) => q && !print.some((p) => meets(p, q)));
    if (!shape) return it;
    const { area, ...off } = shape, on = x > off.x - 80 && x < off.x + off.w && y > off.y - 20 && y < off.y + off.h, right = off.x + off.w + 2 * PAD;
    return { ...it, off, ...(on && right + 90 < frame.x + frame.w && { x: toX(right) }) };
  };
  const alone = items.length === 1 && items[0]?.note === true ? items[0] : null;
  return items.map((it) => {
    if (it === alone && fin(it.x) && fin(it.y)) return besideShape(it);
    if (!["rect", "circle"].includes(it?.type) || it.on === "axes" || !fin(it.x) || !fin(it.y)) return it;
    if (it.text && words && findText(words.filter((l) => l.tokens?.length), it.text).length) return it;
    // Radii are in the items' x units both ways (board.js); half a height (boxed) is in y units.
    const ring = it.type === "circle", rx = it.rx ?? it.r, ry = it.ry ?? it.r, vert = it.boxed ? fromY : fromX;
    const own = ring ? (rx > 0 && ry > 0 ? { x: fromX(it.x - rx), y: fromY(it.y) - vert(ry), w: fromX(2 * rx), h: vert(2 * ry) } : null) : it.w > 0 && it.h > 0 ? { x: fromX(it.x), y: fromY(it.y), w: fromX(it.w), h: fromY(it.h) } : null;
    const cx = own ? own.x + own.w / 2 : fromX(it.x), cy = own ? own.y + own.h / 2 : fromY(it.y);
    try { img ??= decodePng(look.png); } catch { return it; }
    // The middle first; a letter or a gleam there is not the thing: then the spots round it.
    const dx = own ? own.w / 5 : 8, dy = own ? own.h / 5 : 8;
    const shape = [[0, 0], [-dx, 0], [dx, 0], [0, -dy], [0, dy]].map(([a, b]) => shapeAt(img, cx + a, cy + b, frame)).find(Boolean);
    if (!shape || print.some((p) => meets(p, shape)) || (own && (inside(shape, own) || shape.w * shape.h < 0.3 * own.w * own.h))) return it;
    const { r, boxed, ...rest } = it;
    if (ring) {
      const k = shape.area < 0.86 * shape.w * shape.h ? 1.08 : 1.42; // a round shape, or one with corners
      return { ...rest, x: toX(shape.x + shape.w / 2), y: toY(shape.y + shape.h / 2), rx: toX((shape.w / 2) * k + PAD), ry: toX((shape.h / 2) * k + PAD) };
    }
    const a = { x: shape.x - PAD, y: shape.y - PAD, r: shape.x + shape.w + PAD, b: shape.y + shape.h + PAD }, big = own && own.w * own.h > 0.3 * shape.w * shape.h ? own : shape;
    const x = Math.min(a.x, big.x), y = Math.min(a.y, big.y);
    return { ...rest, x: toX(x), y: toY(y), w: toX(Math.max(a.r, big.x + big.w) - x), h: toY(Math.max(a.b, big.y + big.h) - y) };
  });
}
