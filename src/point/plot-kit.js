// What the program's own figures (chart.js, track.js) are made of: strokes and labels in screen units, each label set on
// the first of its places that no stroke and no other label is on.
import { bounds, colorOf, head, textCorners, textWidth } from "./board.js";
import { mathText } from "./mathtext.js";

const r1 = (v) => Math.round(v * 10) / 10;
export const LINE = 1.3, INK = "#0A84FF", STRONG = "#FF3B30";
const crosses = (p, q, b) => { // does the stroke p-q pass through box b?
  let t0 = 0, t1 = 1;
  for (const [d, lo, hi, a] of [[q[0] - p[0], b.x, b.x + b.w, p[0]], [q[1] - p[1], b.y, b.y + b.h, p[1]]]) {
    if (Math.abs(d) < 1e-9) { if (a < lo || a > hi) return false; continue; }
    const u = (lo - a) / d, v = (hi - a) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
  }
  return t0 <= t1;
};
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const shown = (v) => mathText(String(v ?? "")).replace(/(?<=\p{Script=Han})\s*\n\s*(?=\p{Script=Han})/gu, "").replace(/\s+/g, " ").trim();
export const number = (v) => String(Math.round(v * 1e6) / 1e6).replace("-", "−");
export const colour = (c, fallback) => (c ? colorOf(c, fallback) : fallback);

/** A drawing in progress inside `room` {x, y, w, h}. item: the item it is of; k: screen units per point; size: its letters; air: letters between a label and a stroke. */
export function kit(room, { item, k, size, air = 0.12 }) {
  const paths = [], texts = [], width = 2.6 * k;
  const stroke = (pts, color, extra = {}) => { const p = pts.map(([x, y]) => [r1(x), r1(y)]); paths.push({ pts: p, color, width, item, laid: true, ...extra }); return p; };
  const boxOf = (t) => bounds(textCorners(t));
  const cost = (t) => {
    const b = boxOf(t), round = (m) => ({ x: b.x - m, y: b.y + size * 0.1, w: b.w + 2 * m, h: b.h - size * 0.2 }), q = round(size * 0.12), on = (z) => paths.filter((p) => p.pts.some((c, i) => i && crosses(p.pts[i - 1], c, z))).length; // the letters stand in the middle of their row
    const out = b.x < room.x - 0.5 || b.y < room.y - 0.5 || b.x + b.w > room.x + room.w + 0.5 || b.y + b.h > room.y + room.h + 0.5 ? 100 : 0;
    return out + 30 * texts.filter((o) => meets(q, boxOf(o))).length + on(q) * 4 + (air > 0.12 ? on(round(size * air)) : 0);
  };
  return {
    paths, texts, stroke, cost, boxOf,
    arrow(a, b, color, extra) { stroke([a, b], color, extra); stroke(head(a, b, 9 * k), color, { fill: true, closed: true }); },
    dot(x, y, color, fillColor) { stroke(Array.from({ length: 19 }, (_, i) => [x + 4.5 * k * Math.cos((i * Math.PI) / 9), y + 4.5 * k * Math.sin((i * Math.PI) / 9)]), color, { closed: true, fill: true, ...(fillColor && { fillColor }) }); },
    /** lines at the first free of `places` [{x, y, ax, ay}]: the point (x, y) is ax, ay (0 to 1) of the label's own box. */
    label(lines, places, color, { must = true, z = size } = {}) {
      const w = Math.max(...lines.map((l) => textWidth(l, z))), h = lines.length * z * LINE;
      const all = places.map(({ x, y, ax = 0.5, ay = 0.5, far = 0 }) => ({ far, x: r1(x - w * ax), y: r1(y - h * ay), lines, color, size: r1(z), item, laid: true })).map(({ far, ...t }) => ({ t, c: cost(t) + far }));
      const best = all.reduce((a, b) => (b.c < a.c ? b : a));
      if (!must && best.c > 0) return null;
      texts.push(best.t);
      return best.t;
    },
  };
}
