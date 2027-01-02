// A box or ring for a thing that is not print (a balloon, a button, a logo) goes round the whole of it. The planner's
// middle is on the thing, its size is not: a ring without a radius was drawn inside a balloon, and a box cut its top off
// (macOS, 2026-12-26). The thing is the one-colour shape under the mark; a photo has none, and the mark stays as it is.
import { decodePng } from "../executor/native/png.js";
import { arrowTo } from "./arrow-tail.js";
import { marksPage, wantsStroke } from "./page-mark.js";
import { askedKind } from "./quoted.js";
import { findText } from "./snap.js";

const fin = Number.isFinite;
const FROM = /从|從|\bfrom\b/i;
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
 * on; words: its printed lines; own: OpenSkydive's windows on it (own-windows.js), in picture pixels; to / from convert
 * between picture pixels and the items' space. Only in a run asked, in the words said, to mark something on the page.
 */
export function aroundShapes(items, { look, words, said, own: bars = [], toX = (v) => v, toY = toX, fromX = (v) => v, fromY = fromX }) {
  if (!Array.isArray(items) || !look?.png || !marksPage(said)) return items;
  let img = null;
  const print = (words ?? []).flatMap((l) => l.tokens ?? []).map(([, x, y, w, h]) => ({ x, y, w, h })), frame = look.windowImg ?? { x: 0, y: 0, w: look.image.width, h: look.image.height };
  // A button of the command bar is one flat colour too: the ring meant for a balloon went round it (Windows, 2026-12-26).
  const thingAt = (x, y) => { const q = shapeAt(img, x, y, frame); return q && !bars.some((b) => meets(b, q)) ? q : null; };
  const round = (it, b) => {
    if (it.type === "rect") return { ...it, x: toX(b.x - PAD), y: toY(b.y - PAD), w: toX(b.w + 2 * PAD), h: toY(b.h + 2 * PAD) };
    const k = b.area < 0.86 * b.w * b.h ? 1.08 : 1.42; // a round shape, or one with corners
    return { ...it, x: toX(b.x + b.w / 2), y: toY(b.y + b.h / 2), rx: toX((b.w / 2) * k + PAD), ry: toX((b.h / 2) * k + PAD) };
  };
  // The thing a lone note is about lies under it or next to it. The note keeps off it (off, in picture pixels): one flat
  // colour without print looked like free paper, and the words were set on the balloon. On it, they move to its right.
  const besideShape = (it) => {
    try { img ??= decodePng(look.png); } catch { return it; }
    const x = fromX(it.x), y = fromY(it.y) + 8, near = [[0, 0], [-14, 0], [20, 0], [-40, 0], [-80, 0], [60, 0], [120, 0], [0, 50], [0, -50]];
    const shape = near.map(([a, b]) => thingAt(x + a, y + b)).find((q) => q && !print.some((p) => meets(p, q)));
    if (!shape) return it;
    const ringed = wantsStroke(said), kind = askedKind(said) === "rect" ? "rect" : "circle";
    const { area, ...off } = shape, room = (ringed ? 5 : 2) * PAD, on = x > off.x - 80 && x < off.x + off.w + (ringed ? room - PAD : 0) && y > off.y - 20 && y < off.y + off.h, right = off.x + off.w + room;
    // If another window covers the right side of the shape, place the note on the clear left side instead.
    const d = look.display ?? { x: 0, y: 0, width: look.image.width, height: look.image.height };
    const px = d.width / look.image.width, py = d.height / look.image.height;
    const over = (look.over ?? []).map(([x0, y0, x1, y1]) => ({ x: (x0 - d.x) / px, y: (y0 - d.y) / py, w: (x1 - x0) / px, h: (y1 - y0) / py }));
    const blocked = (cx) => over.some((o) => meets(o, { x: cx, y: off.y, w: 120, h: 36 }));
    const left = off.x - room - 120;
    const side = on ? (right + 90 < frame.x + frame.w && !blocked(right) ? right : left >= frame.x && !blocked(left) ? left : null) : null;
    // The mark the words are about comes with them: sent back for it, the planner took another turn.
    return [{ ...it, off, ...(side != null && { x: toX(side) }) }, ...(ringed ? [round({ type: kind, ...(it.color && { color: it.color }) }, shape)] : [])];
  };
  // A line under a thing: level, and as wide as the thing. A planner drew it down a balloon's string, or a stub.
  const underShape = (it) => {
    try { img ??= decodePng(look.png); } catch { return it; }
    const a = [fromX(it.from[0]), fromY(it.from[1])], b = [fromX(it.to[0]), fromY(it.to[1])], x = (a[0] + b[0]) / 2, top = Math.min(a[1], b[1]), flat = Math.abs(a[0] - b[0]) > 3 * Math.abs(a[1] - b[1]);
    // Its middle first, then the rest of it: one drawn from the balloon's left edge to twice its width has its middle beside
    // the balloon, and stayed that long (Windows, 2026-12-26).
    let shape = null;
    for (const at of flat ? [x, x - (b[0] - a[0]) / 4, x + (b[0] - a[0]) / 4] : [x]) for (let y = top - 4; !shape && y > top - 180; y -= 12) shape = thingAt(at, y);
    if (!shape || print.some((p) => meets(p, shape))) return it;
    const y = flat && top > shape.y + shape.h ? top : shape.y + shape.h + PAD, r = shape.x + shape.w, over = 0.3 * shape.w;
    const x0 = flat ? Math.max(shape.x - over, Math.min(shape.x, a[0], b[0])) : shape.x, x1 = flat ? Math.min(r + over, Math.max(r, a[0], b[0])) : r;
    return { ...it, type: "line", from: [toX(x0), toY(y)], to: [toX(x1), toY(y)] };
  };
  // An arrow to a thing comes from beside it. Given as one spot on a balloon's right edge, it got a tail on the left one and
  // lay across the balloon (Windows, 2026-12-26).
  // A tip well inside the thing stops at its edge: red on the red balloon was not to be seen.
  const toEdge = (a, b) => {
    const at = (x, y) => { const p = (Math.round(y) * img.width + Math.round(x)) * (img.data.length / (img.width * img.height)); return [0, 1, 2].map((i) => img.data[p + i]); };
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), c = at(...b), on = (d) => { const q = at(b[0] + ((a[0] - b[0]) * d) / len, b[1] + ((a[1] - b[1]) * d) / len); return q.every((v, i) => Math.abs(v - c[i]) <= TOLERANCE); };
    let d = 0;
    while (d < len && (on(d) || on(d + 2))) d++;
    const e = d > 12 && len - d - 4 >= SMALL ? (d + 4) / len : 0;
    return [toX(b[0] + (a[0] - b[0]) * e), toY(b[1] + (a[1] - b[1]) * e)];
  };
  const toShape = (it) => {
    try { img ??= decodePng(look.png); } catch { return it; }
    const [a, b] = [it.from, it.to].map((p) => [fromX(p[0]), fromY(p[1])]);
    const by = (p) => [[0, 0], [-10, 0], [10, 0], [0, -10], [0, 10]].map(([x, y]) => thingAt(p[0] + x, p[1] + y)).find(Boolean);
    let shape = by(b);
    // Drawn from the balloon outwards when it was to point at it (Windows, 2026-12-26): it comes from beside it too.
    const back = !shape && !FROM.test(said) ? by(a) : null;
    if (back) shape = back;
    if (!shape || print.some((p) => meets(p, shape))) return it;
    let on = 0;
    for (let i = 0; i < 24; i++) { const x = a[0] + ((b[0] - a[0]) * i) / 24, y = a[1] + ((b[1] - a[1]) * i) / 24; if (x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h) on++; }
    if (!back && on <= 14) return { ...it, to: toEdge(a, b) };
    const { tail, tip } = arrowTo(shape, { print, win: frame, own: bars });
    return { ...it, from: [toX(tail[0]), toY(tail[1])], to: [toX(tip[0]), toY(tip[1])] };
  };
  const strokes = items.filter((it) => ["line", "underline", "rect", "circle", "arrow", "polyline"].includes(it?.type)), under = askedKind(said) === "underline" && strokes.length === 1 && ["line", "underline"].includes(strokes[0].type) && strokes[0].on !== "axes" && strokes[0].text == null && !strokes[0].snapped && Array.isArray(strokes[0].from) && Array.isArray(strokes[0].to) ? strokes[0] : null;
  const alone = items.length === 1 && items[0]?.note === true ? items[0] : null;
  // Words that name the thing and are not on the page ("the red balloon") say nothing about print: that arrow's tip stayed
  // in the middle of the balloon (macOS, 2026-12-26).
  const printed = (it) => it.text != null && (!words || findText(words.filter((l) => l.tokens?.length), it.text).length > 0);
  return items.flatMap((it) => {
    if (it === under) return underShape(it);
    if (it === alone && fin(it.x) && fin(it.y)) return besideShape(it);
    if (it?.type === "arrow" && it.on !== "axes" && !it.snapped && !printed(it) && [it.from, it.to].every((p) => Array.isArray(p) && p.every(fin))) return toShape(it);
    if (!["rect", "circle"].includes(it?.type) || it.on === "axes" || !fin(it.x) || !fin(it.y)) return it;
    if (it.text && words && printed(it)) return it;
    // Radii are in the items' x units both ways (board.js); half a height (boxed) is in y units.
    const ring = it.type === "circle", rx = it.rx ?? it.r, ry = it.ry ?? it.r, vert = it.boxed ? fromY : fromX;
    const own = ring ? (rx > 0 && ry > 0 ? { x: fromX(it.x - rx), y: fromY(it.y) - vert(ry), w: fromX(2 * rx), h: vert(2 * ry) } : null) : it.w > 0 && it.h > 0 ? { x: fromX(it.x), y: fromY(it.y), w: fromX(it.w), h: fromY(it.h) } : null;
    const cx = own ? own.x + own.w / 2 : fromX(it.x), cy = own ? own.y + own.h / 2 : fromY(it.y);
    try { img ??= decodePng(look.png); } catch { return it; }
    // The middle first; a letter or a gleam there is not the thing: then the spots round it.
    const dx = own ? own.w / 5 : 8, dy = own ? own.h / 5 : 8;
    const shape = [[0, 0], [-dx, 0], [dx, 0], [0, -dy], [0, dy]].map(([a, b]) => thingAt(cx + a, cy + b)).find(Boolean);
    // A box drawn on the very edge of the thing hides it: there is paper between them (a balloon, macOS, 2026-12-26).
    const gap = ring || !shape ? 0 : PAD / 2, room = shape && { x: shape.x - gap, y: shape.y - gap, w: shape.w + 2 * gap, h: shape.h + 2 * gap };
    if (!shape || print.some((p) => meets(p, shape)) || (own && (inside(room, own) || shape.w * shape.h < 0.3 * own.w * own.h))) return it;
    const { r, boxed, ...rest } = it;
    if (ring) return round(rest, shape);
    const a = { x: shape.x - PAD, y: shape.y - PAD, r: shape.x + shape.w + PAD, b: shape.y + shape.h + PAD }, big = own && own.w * own.h > 0.3 * shape.w * shape.h ? own : shape;
    const x = Math.min(a.x, big.x), y = Math.min(a.y, big.y);
    return { ...rest, x: toX(x), y: toY(y), w: toX(Math.max(a.r, big.x + big.w) - x), h: toY(Math.max(a.b, big.y + big.h) - y) };
  });
}
