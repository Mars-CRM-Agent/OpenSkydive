// The screen board (docs/screen-board.md): mark_screen items, written like a teacher on the user's screen. The
// planner gives a list of items (text blocks, lines, arcs, circles, polygons, axes, points) in the pixels of
// the screen picture it got from a look (look.js), or in screen coordinates without one; this file turns them
// into what the apps draw: coloured polylines and text blocks in screen coordinates (macOS points, Windows
// physical pixels). Shapes are built here, after mapping their centre to the screen, so a hexagon stays regular
// whatever scale the picture had. The apps only stroke, fill and write (PointOverlay.swift, BoardOverlay.cs).
import { mathText } from "./mathtext.js";
import { clipTo } from "./board-axes.js";

export const COLORS = { white: "#FFFFFF", blue: "#0A84FF", yellow: "#FFD60A", green: "#30D158", red: "#FF3B30",
  orange: "#FF9F0A", purple: "#BF5AF2", black: "#1C1C1E" };
export const KINDS = ["text", "line", "arrow", "underline", "polyline", "circle", "arc", "angle", "polygon", "rect", "axes", "point"];
export const MAX_TEXT = 30; // largest letter height, in picture pixels: bigger text crowds the page
export const MAX_ITEMS = 60, MAX_LINES = 16, MAX_CHARS = 600, MAX_POINTS = 8000;

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const r1 = (v) => Math.round(v * 10) / 10;
const rad = (deg) => (deg * Math.PI) / 180;

/** A colour name or #rrggbb -> #RRGGBB; null for anything else. */
export function colorOf(c, fallback = COLORS.blue) {
  if (typeof c !== "string") return fallback;
  const k = c.trim().toLowerCase();
  if (COLORS[k]) return COLORS[k];
  if (/^#[0-9a-f]{6}$/.test(k)) return k.toUpperCase();
  return fallback;
}

/**
 * The space item coordinates are given in. look: {display: {x, y, width, height}, image: {width, height}, dpi} from
 * look.js; norm: the planner answers on a 0-1000 grid (true, or "live" with text sizes in pixels: mark-state.js gridOf). Without a look, coordinates are
 * screen coordinates already. dpi: screen units per point (1 on macOS, monitor scale on Windows).
 */
export function spaceOf(look = null, { norm = false, dpi } = {}) {
  if (!look) return { s: 1, ox: 0, oy: 0, nx: 1, ny: 1, nt: 1, dpi: dpi ?? 1 };
  const s = look.display.width / look.image.width;
  return { s, ox: look.display.x, oy: look.display.y, nx: norm ? look.image.width / 1000 : 1, ny: norm ? look.image.height / 1000 : 1, nt: norm && norm !== "live" ? look.image.width / 1000 : 1, dpi: dpi ?? look.dpi ?? 1 };
}
const P = (sp, x, y) => [r1(sp.ox + x * sp.nx * sp.s), r1(sp.oy + y * sp.ny * sp.s)];
const L = (sp, v) => v * sp.nx * sp.s;
const T = (sp, v) => v * (sp.nt ?? sp.nx) * sp.s; // a letter height

// Points around a circle (screen units), maths angles in degrees counter-clockwise from east (screen y points down).
// With r2, the radius runs from r to r2, so an arc by points passes through both even when they are not quite the
// same distance from its centre (a planner's AF and AH differ by a few units).
function around(c, r, from, to, step = 6, r2 = r) {
  const n = Math.max(2, Math.ceil(Math.abs(to - from) / step));
  return Array.from({ length: n + 1 }, (_, i) => { const a = rad(from + ((to - from) * i) / n), q = r + ((r2 - r) * i) / n; return [r1(c[0] + q * Math.cos(a)), r1(c[1] - q * Math.sin(a))]; });
}
export function head(from, to, size) {
  const a = Math.atan2(to[1] - from[1], to[0] - from[0]), w = 0.45;
  return [[r1(to[0] - size * Math.cos(a - w)), r1(to[1] - size * Math.sin(a - w))], to, [r1(to[0] - size * Math.cos(a + w)), r1(to[1] - size * Math.sin(a + w))]];
}

/**
 * Items -> {paths, texts, warnings, boxes}. paths: {pts, color, width, fill?, closed?}; texts: {x, y, lines, color, size};
 * boxes: each item's screen box with its index, for the placement check (check.js). bg(x, y): background colour
 * under a screen point (open points are filled with it), from the look.
 */
export function buildBoard(items, sp, { bg = () => "#FFFFFF" } = {}) {
  const paths = [], texts = [], warnings = [], boxes = [];
  const width = 2.6 * sp.dpi;
  let axes = null, points = 0;
  // Corners already lettered, so two shapes that share a corner (a hexagon and a square on side AB) letter it once: the
  // second "A" was pushed off the corner and sat by F (Mac m24, 2026-12-25).
  const named = [];
  const list = Array.isArray(items) ? items.slice(0, MAX_ITEMS) : [];
  if (Array.isArray(items) && items.length > MAX_ITEMS) warnings.push(`only the first ${MAX_ITEMS} items are drawn`);
  list.forEach((it, i) => {
    if (!it || typeof it !== "object") return warnings.push(`item ${i + 1}: not an object`);
    if (it.merged) return; // an underline the one before it continues over (snap-sentence.js)
    const kind = KINDS.includes(it.type) ? it.type : it.text != null ? "text" : null;
    if (!kind) return warnings.push(`item ${i + 1}: unknown type ${JSON.stringify(it.type)}`);
    const color = colorOf(it.color, kind === "text" ? COLORS.blue : COLORS.blue);
    const w = fin(it.width) ? Math.min(12, Math.max(1, it.width)) * sp.dpi : width;
    // on: "axes": coordinates are maths units on the last axes of this call.
    const at = (x, y) => (it.on === "axes" && axes ? [r1(axes.o[0] + x * axes.u), r1(axes.o[1] - y * axes.u)] : P(sp, x, y));
    const len = (v) => (it.on === "axes" && axes ? v * axes.u : L(sp, v));
    const add = (pts, extra = {}) => { if (pts.length >= 2) { points += pts.length; paths.push({ pts, color, width: w, ...extra, item: i }); } };
    const label = (text, x, y, size = 15, anchor = "center") => {
      const t = mathText(text).slice(0, 40), sz = r1(Math.max(10 * sp.dpi, Math.min(60 * sp.dpi, T(sp, size)))), cw = textWidth(t, sz);
      // "away" from a direction: the label's near edge one gap past (x, y) along it (an arrow's words past its tail).
      if (anchor?.dir) { const [dx, dy] = anchor.dir, g = 6 * sp.dpi; x += dx * (g + cw / 2); y += dy * (g + sz * 0.6); }
      const x0 = anchor === "left" ? x : x - cw / 2;
      texts.push({ x: r1(x0), y: r1(y - sz * 0.65), lines: [t], color, size: sz, item: i, label: true, of: kind, at: [r1(x0 + cw / 2), r1(y - sz * 0.65 + sz * 0.6)] });
    };
    try {
      switch (kind) {
        case "text": {
          if (!fin(it.x) || !fin(it.y)) throw new Error("x and y are required");
          const lines = mathText(String(it.text ?? "").slice(0, MAX_CHARS)).split(/\r?\n/).slice(0, MAX_LINES);
          // A size is in board units also for text on axes (as axes units, 14 became the largest size there is, 2026-12-24).
          const size = r1(Math.max(10 * sp.dpi, Math.min(T(sp, MAX_TEXT), T(sp, fin(it.size) ? it.size : 16))));
          const [x, y] = at(it.x, it.y);
          texts.push({ x, y, lines, color, size, item: i });
          break;
        }
        case "line": case "arrow": case "underline": case "polyline": {
          const raw = kind === "polyline" ? (Array.isArray(it.points) ? it.points : []) : [it.from, it.to];
          // A curve on axes stays inside them: points past the ranges went off the screen (Mac voice y = x², 2026-12-25).
          const kept = kind === "polyline" && it.on === "axes" && axes?.xmin != null ? clipTo(raw.filter(pair), axes) : raw.filter(pair);
          const pts = kept.slice(0, 2000).map((p) => at(p[0], p[1]));
          // An underline snapped to text that wraps (snap.js): one stroke per printed line after the first.
          if (kind === "underline" && Array.isArray(it.segments)) for (const [a, b] of it.segments.slice(1, 4)) if (pair(a) && pair(b)) add([at(a[0], a[1]), at(b[0], b[1])], { underline: true, snapped: true });
          if (pts.length < 2) throw new Error(kind === "polyline" ? "points needs 2 or more [x, y]" : "from and to are required, as [x, y]");
          add(pts, { ...(it.dashed && { dash: true }), ...(kind === "underline" && { underline: true, ...(it.snapped && { snapped: true }) }) });
          if (kind === "arrow" || it.arrow) add(head(pts.at(-2), pts.at(-1), 11 * sp.dpi), { fill: true, closed: true });
          // An arrow's words stand past its tail, away from what it points at: at the head they covered the balloon
          // it pointed to (Windows, 2026-12-28). Other lines keep theirs at the end.
          if (it.label && kind === "arrow") { const [a, b] = [pts[0], pts[1]], d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; label(it.label, a[0], a[1], 15, { dir: [(a[0] - b[0]) / d, (a[1] - b[1]) / d] }); }
          else if (it.label) label(it.label, pts.at(-1)[0] + 6 * sp.dpi, pts.at(-1)[1] - 12 * sp.dpi, 15, "left");
          break;
        }
        case "circle": {
          if (!fin(it.x) || !fin(it.y)) throw new Error(it.text ? `"${it.text}" was not found as printed on the page: give x and y` : "x and y are required");
          const c = at(it.x, it.y), rx = len(fin(it.rx) ? it.rx : fin(it.r) ? it.r : 18), ry = it.boxed ? it.ry * sp.ny * sp.s : len(fin(it.ry) ? it.ry : fin(it.r) ? it.r : fin(it.rx) ? it.rx : 18); // boxed: half a height, not a radius
          add(Array.from({ length: 73 }, (_, k) => [r1(c[0] + rx * Math.cos(rad(k * 5))), r1(c[1] - ry * Math.sin(rad(k * 5)))]), { closed: true });
          break;
        }
        case "arc": case "angle": {
          // By points (from, to: points on the two rays or ends): the smaller arc between them, the larger with major.
          // angle: a small arc at the vertex x, y between the rays to from and to, the angle a figure names.
          let c, r, r2, from, to;
          if (pair(it.from) && pair(it.to) && fin(it.x) && fin(it.y)) {
            c = at(it.x, it.y);
            const a = at(it.from[0], it.from[1]), b = at(it.to[0], it.to[1]);
            const deg = (p) => (Math.atan2(c[1] - p[1], p[0] - c[0]) * 180) / Math.PI;
            from = deg(a); to = deg(b);
            let sweep = ((to - from) % 360 + 360) % 360;
            if ((sweep > 180) !== (it.major === true)) sweep -= 360;
            to = from + sweep;
            r = kind === "angle" ? (fin(it.r) ? len(it.r) : 16 * sp.dpi) : fin(it.r) ? len(it.r) : Math.hypot(a[0] - c[0], a[1] - c[1]);
            if (kind === "arc" && !fin(it.r)) r2 = Math.hypot(b[0] - c[0], b[1] - c[1]);
          } else {
            if (!fin(it.x) || !fin(it.y) || !fin(it.r)) throw new Error("give x, y (centre or vertex) with from and to points, or x, y, r, start and end");
            c = at(it.x, it.y); r = len(it.r); from = fin(it.start) ? it.start : 0; to = fin(it.end) ? it.end : 90;
          }
          add(around(c, r, from, to, 6, r2 ?? r));
          if (it.label) { const m = rad((from + to) / 2), d = (r + (r2 ?? r)) / 2 + L(sp, kind === "angle" ? 16 : 14); label(it.label, c[0] + d * Math.cos(m), c[1] - d * Math.sin(m)); }
          break;
        }
        case "polygon": {
          let pts;
          if (Array.isArray(it.points)) pts = it.points.filter(pair).slice(0, 200).map((p) => at(p[0], p[1]));
          else if (fin(it.x) && fin(it.y) && fin(it.r) && Number.isInteger(it.sides) && it.sides >= 3 && it.sides <= 24) {
            const c = at(it.x, it.y), r = len(it.r), a0 = 90 + (fin(it.rotate) ? it.rotate : 0);
            pts = Array.from({ length: it.sides }, (_, k) => { const a = rad(a0 + (360 * k) / it.sides); return [r1(c[0] + r * Math.cos(a)), r1(c[1] - r * Math.sin(a))]; });
          } else throw new Error("give points, or x, y, r and sides (3-24)");
          if (pts.length < 3) throw new Error("a polygon needs 3 or more points");
          add([...pts, pts[0]], { closed: true });
          // labels: one per vertex, set outside the shape.
          if (Array.isArray(it.labels)) {
            const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
            it.labels.slice(0, pts.length).forEach((t, k) => {
              if (!t) return;
              const [px, py] = pts[k], d = Math.hypot(px - cx, py - cy) || 1, off = 13 * sp.dpi;
              if (named.some((n) => n.t === String(t).trim() && Math.hypot(n.x - px, n.y - py) <= 6 * sp.dpi)) return;
              named.push({ t: String(t).trim(), x: px, y: py });
              label(String(t), px + ((px - cx) / d) * off, py + ((py - cy) / d) * off);
            });
          }
          break;
        }
        case "rect": {
          if (![it.x, it.y, it.w, it.h].every(fin)) throw new Error("x, y, w and h are required");
          const [x0, y0] = at(it.x, it.y), [x1, y1] = at(it.x + it.w, it.y + (it.on === "axes" ? -it.h : it.h));
          add([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], { closed: true });
          break;
        }
        case "axes": {
          if (!fin(it.x) || !fin(it.y)) throw new Error("x and y (the origin) are required");
          const o = P(sp, it.x, it.y), u = L(sp, fin(it.unit) && it.unit > 0 ? it.unit : 30);
          const xmin = fin(it.xmin) ? it.xmin : -4, xmax = fin(it.xmax) ? it.xmax : 4, ymin = fin(it.ymin) ? it.ymin : -4, ymax = fin(it.ymax) ? it.ymax : 4;
          axes = { o, u, xmin, xmax, ymin, ymax };
          const X = (v) => r1(o[0] + v * u), Y = (v) => r1(o[1] - v * u), hs = 9 * sp.dpi;
          add([[X(xmin), o[1]], [X(xmax), o[1]]]); add(head([X(xmin), o[1]], [X(xmax), o[1]], hs), { fill: true, closed: true });
          add([[o[0], Y(ymin)], [o[0], Y(ymax)]]); add(head([o[0], Y(ymin)], [o[0], Y(ymax)], hs), { fill: true, closed: true });
          const t = 4 * sp.dpi, sz = 14;
          // Labels keep a gap from the axes in their own letter size (the tick "1" sat on the x axis and "O" on the
          // y axis when the gap was in points and the letters in screen units, 2026-12-24): a tick's number below
          // or left of its tick, "O" below and left of the origin, clear of both axes.
          const S = T(sp, sz), g = t + S * 0.3, wd = (v) => textWidth(mathText(v), S);
          // A tick's number where "O" goes is left out, its tick kept: "−1" of a short y axis took O's place and the
          // two read "O−1" (Mac m24 function-3, 2026-12-25).
          const oc = [o[0] - g - wd("O") / 2, o[1] + g + S * 0.55], onO = (x, y, v) => it.origin !== false && Math.abs(x - oc[0]) < (wd(fmt(v)) + wd("O")) / 2 + S * 0.2 && Math.abs(y - oc[1]) < S * 1.1;
          for (const v of [].concat(it.xticks ?? []).filter(fin).slice(0, 30)) { add([[X(v), o[1] - t], [X(v), o[1] + t]]); if (!onO(X(v), o[1] + g + S * 0.55, v)) label(fmt(v), X(v), o[1] + g + S * 0.55, sz); }
          for (const v of [].concat(it.yticks ?? []).filter(fin).slice(0, 30)) { add([[o[0] - t, Y(v)], [o[0] + t, Y(v)]]); if (!onO(o[0] - g - wd(fmt(v)) / 2, Y(v), v)) label(fmt(v), o[0] - g - wd(fmt(v)) / 2, Y(v), sz); }
          label(it.xlabel ?? "x", X(xmax) + g, o[1] + g + S * 0.55, sz, "left");
          label(it.ylabel ?? "y", o[0] + g, Y(ymax) + S * 0.4, sz, "left");
          if (it.origin !== false) label("O", oc[0], oc[1], sz);
          break;
        }
        case "point": {
          if (!fin(it.x) || !fin(it.y)) throw new Error("x and y are required");
          const c = at(it.x, it.y), r = 4.5 * sp.dpi;
          add(around(c, r, 0, 360, 20), { closed: true, fill: true, ...(it.open && { fillColor: bg(c[0], c[1]) }) });
          if (it.label) label(it.label, c[0] + 12 * sp.dpi, c[1] - 12 * sp.dpi, 15);
          break;
        }
      }
    } catch (e) { warnings.push(`item ${i + 1} (${kind}): ${e.message}`); }
    const own = [...paths.filter((p) => p.item === i).flatMap((p) => p.pts), ...texts.filter((t) => t.item === i).flatMap((t) => textCorners(t))];
    if (own.length) boxes.push({ item: i, kind, ...bounds(own) });
  });
  if (points > MAX_POINTS) { warnings.push(`too many points (${points}); drawing was cut`); }
  return { paths, texts, warnings, boxes };
}

const fmt = (v) => (Number.isInteger(v) ? String(v).replace("-", "−") : String(v));

/** A text's width in screen units, roughly: CJK and full-width characters a full em, others about 0.58 em. */
export function textWidth(line, size) {
  let w = 0;
  for (const ch of line) w += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? size : /[\u0300-\u036f]/.test(ch) ? 0 : size * 0.58;
  return w;
}
const LINE = 1.3;
export const textCorners = (t) => {
  const w = Math.max(0, ...t.lines.map((l) => textWidth(l, t.size)));
  return [[t.x, t.y], [t.x + w, t.y + t.lines.length * t.size * LINE]];
};
export function bounds(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: r1(x0), y: r1(y0), w: r1(x1 - x0), h: r1(y1 - y0) };
}
