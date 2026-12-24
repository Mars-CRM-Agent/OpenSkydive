// Labels and figures keep clear of each other on the screen board (docs/screen-board.md). A point's label "(1, 2)"
// set up and right of the point sat on the line through it, an angle's "150°" on another arc, a vertex letter on its
// own edge, and a pair of axes ran its arrow into the working written above it (2026-12-23). Here, after the board
// is laid out in screen units: a figure (axes with what is drawn on them, or a figure.js group) moves off a
// multi-line text it runs into, then every short label moves to the nearest spot where it touches no stroke, no
// point and no other text.
import { blockWidth, lineTop, textCorners, textHeight, textWidth } from "./textbox.js";

/** The box a text's letters cover (tighter than textCorners, which keeps the whole line height). */
export function inkBox(t) {
  const last = t.lines.length - 1, tail = t.fracs?.[last] ? textHeight(t) - lineTop(t, last) - t.size * 0.2 : t.size * 1.08;
  return { x0: t.x, y0: t.y + t.size * 0.12, x1: t.x + blockWidth(t), y1: t.y + lineTop(t, last) + tail };
}
const pad = (b, m) => ({ x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });
const meets = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
export const isLabel = (t) => t.label === true || (t.lines.length === 1 && [...t.lines[0]].length <= 8);

// Does the segment a-b pass through the box? (Liang-Barsky clipping)
function crosses(a, b, r) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

/** Does a stroke (or a filled shape) touch the box? */
export function pathHits(p, r) {
  const m = (p.width ?? 2.6) / 2 + 1, box = pad(r, m);
  for (let k = 1; k < p.pts.length; k++) if (crosses(p.pts[k - 1], p.pts[k], box)) return true;
  if (p.fill && p.pts.length > 2) {
    const xs = p.pts.map((q) => q[0]), ys = p.pts.map((q) => q[1]);
    if (meets(box, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) })) return true;
  }
  return false;
}

/**
 * What a text at its place runs into: strokes, points and other texts. A label of axes sits by its own ticks and
 * arms by design, so with axes set (the axes items) its own item's strokes do not count.
 */
export function clashes(t, paths, texts, { axes = null } = {}) {
  const r = inkBox(t), gap = t.size * 0.15, own = axes?.has(t.item);
  return { paths: paths.filter((p) => !(own && p.item === t.item) && pathHits(p, pad(r, gap))), texts: texts.filter((o) => o !== t && meets(pad(r, gap), inkBox(o))) };
}

/**
 * Moves each short label that runs into a stroke, a point or another text to the nearest free spot within about
 * three letter heights, keeping it in the area ({x0, y0, x1, y1}) and where fits(box, was) allows (no print, the
 * same background). Returns the items whose labels moved.
 */
const FAR = 1e4;

// The middle of each point (a small closed mark that is its item's only stroke), by item.
export function dotsOf(paths) {
  const by = new Map();
  for (const p of paths) by.set(p.item, [...(by.get(p.item) ?? []), p]);
  const dots = new Map();
  for (const [item, own] of by) {
    if (own.length !== 1 || !own[0].closed) continue;
    const xs = own[0].pts.map((q) => q[0]), ys = own[0].pts.map((q) => q[1]);
    if (Math.max(...xs) - Math.min(...xs) < 24) dots.set(item, [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
  }
  return dots;
}
export const away = (b, d) => Math.hypot(Math.max(b.x0 - d[0], 0, d[0] - b.x1), Math.max(b.y0 - d[1], 0, d[1] - b.y1));

export function clearLabels(paths, texts, { area = null, only = null, axes = null, fits = () => true } = {}) {
  const moved = [], dots = dotsOf(paths);
  for (const t of texts) {
    if (!isLabel(t) || t.seated || (only && !only(t))) continue;
    // A label of axes may touch its own ticks where it was put; once it moves, it touches nothing, its own axes
    // included ("O" moved onto the y axis, 2026-12-24).
    const rest = texts.filter((o) => o !== t); // the label at another spot never clashes with itself where it was
    const hit = (x, y) => { const c = clashes({ ...t, x, y }, paths, rest); return c.paths.length + c.texts.length; };
    const c0 = clashes(t, paths, texts, { axes }), d0 = dots.get(t.item), b0 = inkBox(t);
    const astray = d0 && [...dots].some(([i, d]) => i !== t.item && away(b0, d) <= away(b0, d0) + t.size * 0.5);
    if (!c0.paths.length && !c0.texts.length && !astray) continue;
    const w = textWidth(t.lines[0], t.size), inside = (x, y) => !area || (x >= area.x0 && y >= area.y0 && x + w <= area.x1 && y + t.size * 1.2 <= area.y1);
    const was = inkBox(t), ok = (x, y) => inside(x, y) && fits(inkBox({ ...t, x, y }), was);
    // A point's label stays nearest its point; any other label nearest where it was.
    const own = paths.filter((p) => p.item === t.item), xs = own.flatMap((p) => p.pts.map((q) => q[0])), ys = own.flatMap((p) => p.pts.map((q) => q[1]));
    const dot = dots.get(t.item) ?? null;
    // Any other label keeps to the side of its own mark it was put on (an angle's 150° stays in the angle, not
    // across the vertex inside the polygon): a spot on the far side costs more than any spot on the near side.
    const mid = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], ctr = xs.length ? [xs.reduce((a, v) => a + v, 0) / xs.length, ys.reduce((a, v) => a + v, 0) / ys.length] : null;
    const side = (b) => { if (!ctr) return 0; const m0 = mid(was), m1 = mid(b); return (m0[0] - ctr[0]) * (m1[0] - ctr[0]) + (m0[1] - ctr[1]) * (m1[1] - ctr[1]) < 0 ? FAR : 0; };
    const cost = (x, y) => {
      if (!dot) return Math.hypot(x - t.x, y - t.y) + side(inkBox({ ...t, x, y }));
      // A point's label is read as the label of the nearest point: one nearer another point ("(1, 2)" beside
      // "(0, 1)", 2026-12-24) costs more than any spot nearer its own.
      const b = inkBox({ ...t, x, y }), mine = away(b, dot);
      return mine + ([...dots].some(([i, d]) => i !== t.item && away(b, d) <= mine + t.size * 0.5) ? FAR : 0);
    };
    // A point's label is tried right around its point (its box at growing gaps in 16 directions); any other
    // label around where it was.
    const ink = inkBox(t), bw = ink.x1 - ink.x0, bh = ink.y1 - ink.y0;
    const spots = [];
    for (const k of dot ? [0.2, 0.35, 0.5, 0.75, 1, 1.4, 1.9, 2.5] : [0.4, 0.7, 1, 1.4, 1.8, 2.3, 3]) {
      const ring = [];
      if (!dot) for (let d = 0; d < 16; d++) { const a = (d * Math.PI) / 8; ring.push([t.x + Math.cos(a) * k * t.size * 1.2, t.y - Math.sin(a) * k * t.size]); }
      else {
        // Its box k letters off the point: right, left, below, above, and the four corners.
        const g = k * t.size, xs0 = [dot[0] + g, dot[0] - bw / 2, dot[0] - bw - g], ys0 = [dot[1] + g, dot[1] - bh / 2, dot[1] - bh - g];
        // A spot past the area's edge slides back in along it (a point by the screen's left edge keeps its label
        // above and left of it, not across the figure).
        const inX = (v) => (area ? Math.min(Math.max(v, area.x0), area.x1 - bw) : v), inY = (v) => (area ? Math.min(Math.max(v, area.y0), area.y1 - bh) : v);
        for (const x0 of xs0) for (const y0 of ys0) if (x0 !== xs0[1] || y0 !== ys0[1]) ring.push([inX(x0) + (t.x - ink.x0), inY(y0) + (t.y - ink.y0)]);
      }
      spots.push(ring);
    }
    let best = null;
    for (const ring of spots) {
      for (const [x, y] of ring) {
        if (!ok(x, y)) continue;
        const n = hit(x, y), c = cost(x, y);
        if (!best || n < best.n || (n === best.n && c < best.c)) best = { x, y, n, c };
      }
      if (best?.n === 0 && best.c < FAR) break;
    }
    if (best && (best.n < hit(t.x, t.y) || (best.n === 0 && best.c < FAR && cost(t.x, t.y) >= FAR))) { t.x = Math.round(best.x * 10) / 10; t.y = Math.round(best.y * 10) / 10; moved.push(t.item); }
  }
  return [...new Set(moved)];
}

/**
 * Moves a figure (its strokes and labels, by item) off a multi-line text it runs into: the shortest of the four ways
 * that frees it and stays in the area. groups: [Set of item indices]. Returns the groups' items that moved.
 */
export function clearFigures(paths, texts, groups, { area = null, fits = () => true } = {}) {
  const moved = [];
  for (const g of groups) {
    const own = (x) => g.has(x.item);
    const gp = paths.filter(own), gt = texts.filter(own);
    if (!gp.length) continue;
    const others = texts.filter((t) => !own(t) && !isLabel(t));
    const box = () => {
      const pts = [...gp.flatMap((p) => p.pts), ...gt.flatMap(textCorners)];
      return { x0: Math.min(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), x1: Math.max(...pts.map((q) => q[0])), y1: Math.max(...pts.map((q) => q[1])) };
    };
    const runsInto = (o) => { const r = pad(inkBox(o), o.size * 0.3); return gp.some((p) => pathHits(p, r)) || gt.some((t) => meets(r, inkBox(t))); };
    const hits = others.filter(runsInto);
    if (!hits.length) continue;
    // Moved whole first; when no way is free (the window ends), shrunk about its centre too, as little as will do.
    const b0 = box(), m = 0.4 * Math.max(...hits.map((o) => o.size)), c = [(b0.x0 + b0.x1) / 2, (b0.y0 + b0.y1) / 2];
    let pick = null;
    for (const k of [1, 0.9, 0.8, 0.7, 0.6]) {
      const T = (p, dx, dy) => [c[0] + (p[0] - c[0]) * k + dx, c[1] + (p[1] - c[1]) * k + dy];
      // A text keeps its size: its middle follows the figure.
      const Tt = (t, dx, dy) => { const w = inkBox(t), q = T([(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2], dx, dy); return { ...t, x: t.x + q[0] - (w.x0 + w.x1) / 2, y: t.y + q[1] - (w.y0 + w.y1) / 2 }; };
      const b = { x0: c[0] + (b0.x0 - c[0]) * k, y0: c[1] + (b0.y0 - c[1]) * k, x1: c[0] + (b0.x1 - c[0]) * k, y1: c[1] + (b0.y1 - c[1]) * k };
      const ways = [[0, 0], ...hits.flatMap((o) => { const r = inkBox(o); return [[0, r.y1 + m - b.y0], [0, r.y0 - m - b.y1], [r.x1 + m - b.x0, 0], [r.x0 - m - b.x1, 0]]; })];
      const at = ([dx, dy]) => {
        if (area && (b.x0 + dx < area.x0 || b.y0 + dy < area.y0 || b.x1 + dx > area.x1 || b.y1 + dy > area.y1)) return null;
        if (!fits({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy }, b0)) return null;
        const sp = gp.map((p) => ({ ...p, pts: p.pts.map((q) => T(q, dx, dy)) })), st = gt.map((t) => Tt(t, dx, dy));
        const free = !others.some((o) => { const r = pad(inkBox(o), o.size * 0.3); return sp.some((p) => pathHits(p, r)) || st.some((t) => meets(r, inkBox(t))); });
        return free ? { sp, st } : null;
      };
      for (const w of ways.sort((p, q) => Math.hypot(...p) - Math.hypot(...q))) if ((pick = at(w))) break;
      if (pick) break;
    }
    if (!pick) continue;
    const r1 = (v) => Math.round(v * 10) / 10;
    gp.forEach((p, i) => { p.pts = pick.sp[i].pts.map((q) => [r1(q[0]), r1(q[1])]); });
    gt.forEach((t, i) => { t.x = r1(pick.st[i].x); t.y = r1(pick.st[i].y); });
    moved.push(...g);
  }
  return [...new Set(moved)];
}
