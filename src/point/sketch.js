// A figure a planner drew stroke by stroke beside its working (a force diagram, a circuit, a path with its marks) as one
// block that lay-out.js can place: its strokes keep their proportions, scaled as a whole into the room it gets, and its
// short labels are set again round their places at the letter size of the drawing. Left where the planner had put it, the
// figure stood on the working while half of the answer area was empty (macOS, 2026-12-26).
import { bounds, buildBoard, textCorners, textWidth } from "./board.js";
import { figurePoints, uniformFigures } from "./figure.js";
import { kit, LINE } from "./plot-kit.js";

const STROKES = ["line", "arrow", "polyline", "point", "polygon", "arc", "angle", "circle", "rect", "axes"], GROW = 1.7, LEAST = 0.5, WANTED = 0.8;
const fin = Number.isFinite;

const spots = (it) => (it.type === "rect" ? (fin(it.w) && fin(it.h) ? [[it.x, it.y], [it.x + it.w, it.y + it.h]] : null) : figurePoints(it));

/**
 * The hand-drawn figure among the items: {type: "sketch", own: Set of item indices, paths, texts, w, h}, or null. toScreen: an item's place on
 * the screen; free(x, y): is that place clear of the page's print? A figure on the page's own picture stays where it is.
 */
export function sketchOf(items, { sp, bg, toScreen, free }) {
  const own = new Set(items.map((it, i) => i).filter((i) => { const it = items[i]; return it && STROKES.includes(it.type) && !it.snapped && !it.text && !it.fixed && it.q == null && it.on !== "axes" && (spots(it)?.length ?? 0) > 0; }));
  if (own.size < 3 && ![...own].some((i) => ["polygon", "axes"].includes(items[i].type))) return null;
  const at = [...own].flatMap((i) => spots(items[i])).map((p) => toScreen(...p));
  if (at.filter((p) => free(...p)).length < at.length * 0.6) return null;
  const b = bounds(at), m = Math.max(24 * sp.dpi, 0.12 * Math.max(b.w, b.h));
  items.forEach((it, i) => {
    if (!it || own.has(i) || it.merged || it.fixed || it.note || it.q != null) return;
    if (it.on === "axes") return own.add(i);
    if ((it.type ?? "text") !== "text" || !fin(it.x) || !fin(it.y) || /\n/.test(String(it.text)) || [...String(it.text ?? "")].length > (/^\s*t\s*=[^=]*[,，]/i.test(it.text) ? 24 : 12)) return; // "t=2s, v=10m/s" is a label
    const [x, y] = toScreen(it.x, it.y);
    if (x > b.x - 2.5 * m && x < b.x + b.w + m && y > b.y - 1.5 * m && y < b.y + b.h + m) own.add(i);
  });
  const only = items.map((it, i) => (own.has(i) ? it : { merged: true })), { paths, texts } = buildBoard(uniformFigures(only, sp).items, sp, { bg });
  if (!paths.length) return null;
  const box = bounds(paths.flatMap((p) => p.pts));
  return { type: "sketch", own, paths, texts, box };
}

// A label's middle beside the strokes' box, and what a sketch needs round its strokes at scale f for labels at `size`.
const middle = (t) => { const b = bounds(textCorners(t)); return [b.x + b.w / 2, b.y + b.h / 2, b.w]; };
// Its end that was nearer the drawing stays put when the letters grow: [x of the label's middle, its width] in the new drawing.
function set(s, t, size, f) {
  const [x, , w0] = middle(t), w = Math.max(...t.lines.map((l) => textWidth(l, size))), c = s.box.x + s.box.w / 2, x0 = x - w0 / 2, x1 = x + w0 / 2;
  return [x0 >= c ? (x0 - s.box.x) * f + w / 2 : x1 <= c ? (x1 - s.box.x) * f - w / 2 : (x - s.box.x) * f, w];
}
function edges(s, size, f) {
  const e = { l: 4, r: 4, t: 4, b: 4 };
  for (const t of s.texts) {
    const [x, w] = set(s, t, size, f), y = (middle(t)[1] - s.box.y) * f, h = size * LINE;
    // Half a letter more than it needs, so that a label on a stroke can step off it: "G=mg=20N" stood on its arrow (macOS, 2026-12-27).
    const m = size * 0.7;
    e.l = Math.max(e.l, w / 2 - x + m); e.r = Math.max(e.r, x + w / 2 - s.box.w * f + m); e.t = Math.max(e.t, h / 2 - y + m); e.b = Math.max(e.b, y + h / 2 - s.box.h * f + m);
  }
  return e;
}
// Up to `FULL` points: a force diagram of 100 stood small in a room of 400 (macOS, 2026-12-27).
const FULL = 260, grow = (s, k) => Math.max(GROW, Math.min(4, (FULL * k) / Math.max(1, s.box.w, s.box.h)));
const sized = (s, size, f) => { const e = edges(s, size, f); return [s.box.w * f + e.l + e.r, s.box.h * f + e.t + e.b]; };

/** The least, the wanted and the largest size of a sketch, its labels at `size`. */
export function sketchSize(s, size, k = 1) {
  const [minW, minH] = sized(s, size, LEAST), [w, h] = sized(s, size, Math.max(WANTED, grow(s, k) * 0.65)), [maxW, maxH] = sized(s, size, grow(s, k));
  return { minW, minH, w, h, maxW, maxH };
}

/** {paths, texts} of a sketch in room {x, y, w, h}. */
export function drawSketch(s, room, { size = 16, k = 1 } = {}) {
  let f = grow(s, k);
  while (f > 0.1 && (([w, h]) => w > room.w || h > room.h)(sized(s, size, f))) f *= 0.97;
  const e = edges(s, size, f), at = ([x, y]) => [room.x + e.l + (x - s.box.x) * f, room.y + e.t + (y - s.box.y) * f], paths = [], texts = [];
  const d = kit(room, { item: 0, k, size, air: 0.4 });
  for (const p of s.paths) paths.push({ ...p, pts: d.stroke(p.pts.map(at), p.color, { width: p.width }), laid: true });
  for (const t of s.texts) {
    const y = at([0, middle(t)[1]])[1], x = room.x + e.l + set(s, t, size, f)[0], g = size * 0.8;
    // Its own place first, then round it, nearer places before farther ones.
    const half = Math.max(...t.lines.map((l) => textWidth(l, size))) / 2 + size * 0.4;
    const places = [[0, 0], ...[0.6, 1.2, 2, 3, 4.2].flatMap((r) => [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]].map(([u, v]) => [u * r * g, v * r * g])), [half, 0], [-half, 0], [half, g], [-half, g], [half, -g], [-half, -g]].map(([dx, dy]) => ({ x: x + dx, y: y + dy, far: Math.hypot(dx, dy) / (2.5 * size) }));
    texts.push({ ...d.label(t.lines, places, t.color), item: t.item });
  }
  return { paths, texts };
}
