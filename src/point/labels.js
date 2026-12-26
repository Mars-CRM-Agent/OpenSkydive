// Labels and figures keep clear of each other on the screen board (docs/screen-board.md). A point's label "(1, 2)"
// set up and right of the point sat on the line through it, an angle's "150°" on another arc, a vertex letter on its
// own edge, and a pair of axes ran its arrow into the working written above it (2026-12-23). Here, after the board
// is laid out in screen units: a figure (axes with what is drawn on them, or a figure.js group) moves off a
// multi-line text it runs into, then every short label moves to the nearest spot where it touches no stroke, no
// point and no other text.
import { textCorners, textWidth } from "./board.js";
/** The box a text's letters cover (tighter than textCorners, which keeps the whole line height). */
export function inkBox(t) {
  const w = Math.max(0, ...t.lines.map((l) => textWidth(l, t.size)));
  return { x0: t.x, y0: t.y + t.size * 0.12, x1: t.x + w, y1: t.y + t.size * (t.lines.length - 1) * 1.3 + t.size * 1.08 };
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
  // A caption longer than a label keeps a wider gap: one 7 px off the y axis read as written on it (2026-12-24).
  const r = inkBox(t), gap = t.size * ([...(t.lines[0] ?? "")].length > 8 ? 0.5 : 0.15), own = axes?.has(t.item);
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

// A polyline whose ends lie no further apart than its longest side outlines a shape too (a square drawn as three
// sides on the hexagon's edge, 2026-12-24).
const outlines = (p) => {
  if (p.closed) return true;
  if (p.pts.length < 3 || p.pts.length > 13) return false;
  const side = Math.max(...p.pts.slice(1).map((q, k) => Math.hypot(q[0] - p.pts[k][0], q[1] - p.pts[k][1])));
  return Math.hypot(p.pts[0][0] - p.pts.at(-1)[0], p.pts[0][1] - p.pts.at(-1)[1]) <= side * 1.05;
};

// Is the point inside a figure's outline (of another item, wider than a point)?
function inFigure(q, paths, item) {
  return paths.some((p) => {
    if (p.item === item || p.fill || !outlines(p)) return false;
    const xs = p.pts.map((v) => v[0]);
    if (Math.max(...xs) - Math.min(...xs) < 24) return false;
    let n = false;
    for (let i = 0, j = p.pts.length - 1; i < p.pts.length; j = i++) {
      const [xi, yi] = p.pts[i], [xj, yj] = p.pts[j];
      if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) n = !n;
    }
    return n;
  });
}

// The corners of figures: the ends and bends of polygons, polylines and lines (not points, not curves).
function cornersOf(paths, dots) {
  const out = [];
  for (const p of paths) {
    if (dots.has(p.item) || p.fill || p.underline || p.pts.length > 13) continue;
    for (const q of p.pts) if (!out.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < 3)) out.push(q);
  }
  return out;
}
// A text that names a vertex: one capital letter, maybe primed or numbered (A, B', C1).
const VERTEX = /^[A-Z]['′’]?[0-9₀-₉]?$/;
const TICK = /^[−-]?\d+(\.\d+)?$/;

export function clearLabels(paths, texts, { area = null, only = null, axes = null, fits = () => true } = {}) {
  const moved = [], dropped = new Set(), dots = dotsOf(paths), corners = cornersOf(paths, dots);
  // Each vertex letter has its own corner, by text: a polygon's labels are one item, and keyed by item all six took
  // the first one's corner and were pulled round it (Mac hexagon, 2026-12-25: A, B and F inside and left of it).
  const vtx = new Map(), pt = (t) => vtx.get(t) ?? dots.get(t.item), has = (t) => pt(t) != null;
  const others = (t) => [...[...dots].filter(([i]) => i !== t.item).map(([, d]) => d), ...[...vtx].filter(([o]) => o !== t).map(([, d]) => d)];
  // A vertex's letter written as text (not a point's label) belongs to the corner nearest it, within two letter
  // heights: it is placed by that corner, as a point's label by its point ("A" inside the square, 2026-12-24).
  // Not an axes' label ("O" is the origin, not a vertex: as one, every tick of those axes read as
  // astray from it and moved, 2026-12-24).
  for (const t of texts) {
    if (dots.has(t.item) || t.of === "axes" || !VERTEX.test(t.lines[0]?.trim() ?? "") || t.lines.length !== 1 || t.seated || (only && !only(t))) continue;
    const b = inkBox(t), m = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    const near = corners.map((q) => [q, Math.hypot(q[0] - m[0], q[1] - m[1])]).sort((a, z) => a[1] - z[1])[0];
    if (near && near[1] <= t.size * 2) vtx.set(t, near[0]);
  }
  // Points' labels first: they have one place to be, by their point; an angle's or an arc's label then keeps off them.
  const order = [...texts.filter(has), ...texts.filter((t) => !has(t) && t.of === "angle"), ...texts.filter((t) => !has(t) && t.of !== "angle")];
  for (const t of order) {
    if (!isLabel(t) || t.seated || (only && !only(t))) continue;
    // A label of axes may touch its own ticks where it was put; once it moves, it touches nothing, its own axes
    // included ("O" moved onto the y axis, 2026-12-24).
    // The label at another spot never clashes with itself where it was; a point's label goes first and does not
    // make way for an angle's or an arc's label that moves after it (they keep off it then).
    const rest = texts.filter((o) => o !== t && !(has(t) && isLabel(o) && !has(o) && !o.seated && (o.label === true || (only && only(o)))));
    // Crossing a figure's side or another text reads worse than touching an arc: it counts twice.
    const hit = (x, y) => { const c = clashes({ ...t, x, y }, paths, rest); return c.paths.reduce((n, p) => n + (outlines(p) ? 2 : 1), 0) + 2 * c.texts.length; };
    const c0 = clashes(t, paths, texts, { axes }), d0 = pt(t), b0 = inkBox(t);
    const astray = d0 && others(t).some((d) => away(b0, d) <= away(b0, d0) + t.size * 0.5);
    // A point's or a vertex's label inside a figure reads as something in it: it goes outside.
    // (A polygon's own letters count its own outline: they are its item.)
    const self = vtx.has(t) ? -1 : t.item;
    const shut = d0 && inFigure([(b0.x0 + b0.x1) / 2, (b0.y0 + b0.y1) / 2], paths, self);
    if (!c0.paths.length && !c0.texts.length && !astray && !shut) continue;
    // A point's or a vertex's label too big for the room by its point (between an angle's small arc and an arc round
    // the same corner, Mac 2026-12-25) tries smaller sizes before it settles on touching a stroke.
    const size0 = t.size, tries = [];
    for (const z of [1, 0.85, 0.7, 0.55]) {
    t.size = Math.round(size0 * z * 10) / 10;
    const w = textWidth(t.lines[0], t.size), inside = (x, y) => !area || (x >= area.x0 && y >= area.y0 && x + w <= area.x1 && y + t.size * 1.2 <= area.y1);
    const ink = inkBox(t), bw = ink.x1 - ink.x0, bh = ink.y1 - ink.y0;
    const was = inkBox(t), ok = (x, y) => inside(x, y) && fits(inkBox({ ...t, x, y }), was);
    // A point's label stays nearest its point; any other label nearest where it was.
    const own = paths.filter((p) => p.item === t.item), xs = own.flatMap((p) => p.pts.map((q) => q[0])), ys = own.flatMap((p) => p.pts.map((q) => q[1]));
    const dot = pt(t) ?? null;
    // Any other label keeps to the side of its own mark it was put on (an angle's 150° stays in the angle, not
    // across the vertex inside the polygon): a spot on the far side costs more than any spot on the near side.
    const mid = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], ctr = xs.length ? [xs.reduce((a, v) => a + v, 0) / xs.length, ys.reduce((a, v) => a + v, 0) / ys.length] : null;
    // Where it was meant to be (board.js `at`), not where earlier steps pushed it.
    const home = t.at ? [t.at[0] - (ink.x1 - ink.x0) / 2 + (t.x - ink.x0), t.at[1] - (ink.y1 - ink.y0) / 2 + (t.y - ink.y0)] : [t.x, t.y];
    const side = (b) => { if (!ctr) return 0; const m0 = mid(inkBox({ ...t, x: home[0], y: home[1] })), m1 = mid(b); return (m0[0] - ctr[0]) * (m1[0] - ctr[0]) + (m0[1] - ctr[1]) * (m1[1] - ctr[1]) < 0 ? FAR : 0; };
    // Labels stand outside the figures they name (a vertex letter inside the hexagon read as another point's, 2026-12-24).
    const inFig = (b) => (inFigure(mid(b), paths, self) ? 1 : 0);
    const cost = (x, y) => {
      if (!dot) return Math.hypot(x - home[0], y - home[1]) + side(inkBox({ ...t, x, y }));
      // A point's label is read as the label of the nearest point: one nearer another point ("(1, 2)" beside
      // "(0, 1)", 2026-12-24) costs more than any spot nearer its own.
      const b = inkBox({ ...t, x, y }), mine = away(b, dot);
      return mine + (others(t).some((d) => away(b, d) <= mine + t.size * 0.5) ? FAR : 0);
    };
    // A point's label is tried right around its point (its box at growing gaps in 16 directions); any other
    // label around where it was meant to be.
    const spots = [];
    // A tick's number is read by its tick: it looks only close by, and is left out when it finds no free spot there.
    const tick = t.of === "axes" && TICK.test(t.lines[0] ?? "");
    for (const k of dot ? [0.2, 0.35, 0.5, 0.75, 1, 1.4, 1.9, 2.5] : tick ? [0.4, 0.7] : [0.4, 0.7, 1, 1.4, 1.8, 2.3, 3]) {
      const ring = [];
      if (!dot) for (let d = 0; d < 16; d++) { const a = (d * Math.PI) / 8; ring.push([home[0] + Math.cos(a) * k * t.size * 1.2, home[1] - Math.sin(a) * k * t.size]); }
      else {
        // Its box k letters off the point: right, left, below, above, and the four corners.
        const g = k * t.size, xs0 = [dot[0] + g, dot[0] - bw / 2, dot[0] - bw - g], ys0 = [dot[1] + g, dot[1] - bh / 2, dot[1] - bh - g];
        // A spot past the area's edge slides back in along it (a point by the screen's left edge keeps its label
        // above and left of it, not across the figure).
        const inX = (v) => (area ? Math.min(Math.max(v, area.x0), area.x1 - bw) : v), inY = (v) => (area ? Math.min(Math.max(v, area.y0), area.y1 - bh) : v);
        for (const x0 of xs0) for (const y0 of ys0) if (x0 !== xs0[1] || y0 !== ys0[1]) ring.push([inX(x0) + (t.x - ink.x0), inY(y0) + (t.y - ink.y0)]);
        // And its middle in 16 directions round the point, so a corner whose free side lies between those eight
        // (a vertex shared by a hexagon and a square, its angle marked) still gets a spot by it.
        for (let d = 0; d < 16; d++) { const an = (d * Math.PI) / 8, r = g + Math.hypot(bw, bh) / 2; ring.push([inX(dot[0] + Math.cos(an) * r - bw / 2) + (t.x - ink.x0), inY(dot[1] - Math.sin(an) * r - bh / 2) + (t.y - ink.y0)]); }
      }
      spots.push(ring);
    }
    let best = null;
    for (const ring of spots) {
      for (const [x, y] of ring) {
        if (!ok(x, y)) continue;
        const n = hit(x, y), c = cost(x, y);
        // Nearest its own point first, then outside the figures, then fewest clashes, then nearest its place.
        const far = (c >= FAR ? 2 : 0) + inFig(inkBox({ ...t, x, y }));
        if (!best || far < best.far || (far === best.far && (n < best.n || (n === best.n && c < best.c)))) best = { x, y, n, c, far };
      }
      if (best?.n === 0 && best.far === 0) break;
    }
    const c1 = cost(t.x, t.y), n1 = hit(t.x, t.y), f1 = (c1 >= FAR ? 2 : 0) + inFig(inkBox(t));
    tries.push({ z: t.size, best, c1, n1, f1, tick });
    if (!dot || tick || (best?.n === 0 && best.far === 0)) break;
    }
    // No clean spot at any size: the size that clashes least (Mac m27: full size touched five strokes, taken anyway).
    const rank = (r) => (r.best ? r.best.far * 100 + r.best.n : Infinity), pick = tries.find((r) => r.best?.n === 0 && r.best.far === 0) ?? tries.reduce((a, r) => (rank(r) < rank(a) ? r : a), tries[0]);
    t.size = pick.z;
    const { best, c1, n1, f1, tick } = pick;
    // ("1" by the point (0, 1) whose label took its spot moved up beside "2" and read as 12, 2026-12-24.)
    if (tick && !(best?.n === 0 && best.far === 0) && n1 > 0) { dropped.add(t); moved.push(t.item); continue; }
    if (best && (best.far < f1 || (best.far === f1 && (best.n < n1 || (best.n === n1 && best.c < c1 - t.size * 0.5))))) { t.x = Math.round(best.x * 10) / 10; t.y = Math.round(best.y * 10) / 10; moved.push(t.item); }
  }
  for (let i = texts.length - 1; i >= 0; i--) if (dropped.has(texts[i])) texts.splice(i, 1);
  return [...new Set(moved)];
}

/**
 * Moves a figure (its strokes and labels, by item) off a multi-line text it runs into: the shortest of the four ways
 * that frees it and stays in the area. groups: [Set of item indices]. Returns the groups' items that moved.
 */
const inkBoxOf = (ps) => { const q = ps.flatMap((p) => p.pts); return { x0: Math.min(...q.map((v) => v[0])), y0: Math.min(...q.map((v) => v[1])), x1: Math.max(...q.map((v) => v[0])), y1: Math.max(...q.map((v) => v[1])) }; };
export function clearFigures(paths, texts, groups, { area = null, fits = () => true } = {}) {
  const moved = [];
  for (const g of groups) {
    const own = (x) => g.has(x.item);
    const gp = paths.filter(own), gt = texts.filter(own);
    if (!gp.length) continue;
    // A one-line caption just above or below the figure ("y = x + 1 (x ≠ 1)") goes with it: left behind, it walled the
    // figure in against the working (Mac m24 function-1, 2026-12-25). It keeps its gap to the figure's edge.
    const fb = inkBoxOf(gp), caps = new Map();
    for (const t of texts) {
      if (own(t) || isLabel(t) || t.seated || t.lines.length !== 1) continue;
      const r = inkBox(t), gap = Math.max(r.y0 - fb.y1, fb.y0 - r.y1);
      if (gap < t.size * 2 && Math.min(r.x1, fb.x1) - Math.max(r.x0, fb.x0) >= Math.min(r.x1 - r.x0, fb.x1 - fb.x0) * 0.5) { gt.push(t); caps.set(t, r.y0 + r.y1 > fb.y0 + fb.y1 ? ["below", Math.max(r.y0 - fb.y1, t.size * 0.5)] : ["above", Math.max(fb.y0 - r.y1, t.size * 0.5)]); }
    }
    const others = texts.filter((t) => !gt.includes(t) && !own(t) && !isLabel(t));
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
    for (const k of [1, 0.9, 0.8, 0.7, 0.6, 0.5]) {
      const T = (p, dx, dy) => [c[0] + (p[0] - c[0]) * k + dx, c[1] + (p[1] - c[1]) * k + dy];
      // A label shrinks with the figure (down to 0.7, so the ticks of smaller axes do not run into each other); its
      // middle follows the figure.
      const Tc = (t, dx, dy) => { const [side, gap] = caps.get(t), w = inkBox(t), v = inkBox(t), cx = T([(w.x0 + w.x1) / 2, 0], dx, dy)[0];
        const y = side === "below" ? T([0, fb.y1], dx, dy)[1] + gap - v.y0 : T([0, fb.y0], dx, dy)[1] - gap - v.y1;
        return { ...t, x: t.x + cx - (w.x0 + w.x1) / 2, y: t.y + y }; };
      const Tt = (t, dx, dy) => { if (caps.has(t)) return Tc(t, dx, dy); const w = inkBox(t), q = T([(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2], dx, dy), s = { ...t, size: Math.round(t.size * Math.max(0.7, k) * 10) / 10 }, v = inkBox(s); return { ...s, x: s.x + q[0] - (v.x0 + v.x1) / 2, y: s.y + q[1] - (v.y0 + v.y1) / 2 }; };
      const b = { x0: c[0] + (b0.x0 - c[0]) * k, y0: c[1] + (b0.y0 - c[1]) * k, x1: c[0] + (b0.x1 - c[0]) * k, y1: c[1] + (b0.y1 - c[1]) * k };
      const ways = [[0, 0], ...hits.flatMap((o) => { const r = inkBox(o); return [[0, r.y1 + m - b.y0], [0, r.y0 - m - b.y1], [r.x1 + m - b.x0, 0], [r.x0 - m - b.x1, 0]]; })];
      const at = ([dx, dy]) => {
        if (area && (b.x0 + dx < area.x0 || b.y0 + dy < area.y0 || b.x1 + dx > area.x1 || b.y1 + dy > area.y1)) return null;
        if (!fits({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy }, b0)) return null;
        const sp = gp.map((p) => ({ ...p, pts: p.pts.map((q) => T(q, dx, dy)) })), st = gt.map((t) => Tt(t, dx, dy));
        if (area && st.some((t) => { const v = inkBox(t); return v.x0 < area.x0 || v.y0 < area.y0 || v.x1 > area.x1 || v.y1 > area.y1; })) return null;
        const free = !others.some((o) => { const r = pad(inkBox(o), o.size * 0.3); return sp.some((p) => pathHits(p, r)) || st.some((t) => meets(r, inkBox(t))); });
        return free ? { sp, st } : null;
      };
      for (const w of ways.sort((p, q) => Math.hypot(...p) - Math.hypot(...q))) if ((pick = at(w))) break;
      if (pick) break;
    }
    if (!pick) { moved.push(...textAside(hits, gp, gt, texts, { area, fits, m, box: box() })); continue; }
    const r1 = (v) => Math.round(v * 10) / 10;
    gp.forEach((p, i) => { p.pts = pick.sp[i].pts.map((q) => [r1(q[0]), r1(q[1])]); });
    gt.forEach((t, i) => { const dx = pick.st[i].x - t.x, dy = pick.st[i].y - t.y; t.x = r1(pick.st[i].x); t.y = r1(pick.st[i].y); t.size = pick.st[i].size; if (t.at) t.at = [r1(t.at[0] + dx), r1(t.at[1] + dy)]; });
    moved.push(...g, ...gt.map((t) => t.item));
  }
  return [...new Set(moved)];
}

// A figure that cannot get off a text (no room in the window): the text goes beside the figure instead, above, below,
// left or right, set smaller (down to 0.8) when it does not fit there. Seated answers stay. Returns the moved items.
function textAside(hits, gp, gt, texts, { area, fits, m, box: fb }) {
  const out = [];
  for (const o of hits) {
    if (o.seated) continue;
    const rest = texts.filter((t) => t !== o && !gt.includes(t));
    for (const k of [1, 0.9, 0.8]) {
      const s = { ...o, size: Math.round(o.size * k * 10) / 10 }, r = inkBox(s);
      const ways = [[0, fb.y0 - m - r.y1], [0, fb.y1 + m - r.y0], [fb.x0 - m - r.x1, 0], [fb.x1 + m - r.x0, 0]].sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
      const ok = ways.find(([dx, dy]) => {
        const b = { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy };
        if (area && (b.x0 < area.x0 || b.y0 < area.y0 || b.x1 > area.x1 || b.y1 > area.y1)) return false;
        if (!fits(b, r) || fits.covers?.({ ...s, x: s.x + dx, y: s.y + dy }, o)) return false;
        const q = pad(b, s.size * 0.3);
        return !gp.some((p) => pathHits(p, q)) && !gt.some((t) => meets(q, inkBox(t))) && !rest.some((t) => meets(q, inkBox(t)));
      });
      if (!ok) continue;
      o.size = s.size; o.x = Math.round((o.x + ok[0]) * 10) / 10; o.y = Math.round((o.y + ok[1]) * 10) / 10;
      out.push(o.item);
      break;
    }
  }
  return out;
}
