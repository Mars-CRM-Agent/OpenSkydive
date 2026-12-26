// Checks a drawn screen board's figures (docs/screen-board.md), for tests and the live-test audit: what the planner
// asked for (its mark_screen items) against what was drawn (the mark event's board). Three rules, each from a
// review of live takes (2026-12-23), and a fourth from the founder's (2026-12-24):
//   shape: a figure is drawn the shape it was given: every distance between its corners keeps the same ratio to
//          the planner's own (a regular hexagon stays regular, a square square), within 3 %;
//   arc:   an arc given by its centre and two points starts and ends on the corners or points drawn there;
//   clear: a label (a shape's own words, or a short text in a figure) touches no stroke, point or other text, and
//          no figure runs into the working written beside it;
//   near:  a point's label is nearest its own point, by more than half a letter, and within two letter heights;
//   vertex: each of a polygon's letters (its labels) is nearer its own corner than any other corner of it (Mac,
//          2026-12-25: A, B and F of a hexagon were moved inside it and to its left).
import { figuresOf, shapeSides, unevenness } from "./figure.js";
import { away, clashes, dotsOf, inkBox, pathHits } from "./labels.js";

const fin = Number.isFinite, pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const say = (n) => Math.round(n * 10) / 10;

// The corners a figure item was given and where they were drawn, matched in order.
function corners(it, paths, i) {
  const own = paths.filter((p) => p.item === i);
  if ((it.type === "polygon" || it.type === "polyline") && Array.isArray(it.points)) {
    const pts = it.points.filter(pair), drawn = (it.type === "polygon" ? own.find((p) => p.closed) : own[0])?.pts;
    return drawn && drawn.length >= pts.length ? pts.map((p, k) => [p, drawn[k]]) : [];
  }
  if (it.type === "point" && pair([it.x, it.y]) && own[0]) {
    const xs = own[0].pts.map((q) => q[0]), ys = own[0].pts.map((q) => q[1]);
    return [[[it.x, it.y], [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]]];
  }
  return [];
}

/** Problems with a board's figures: [{rule, item, detail}] (items numbered from 1, as the planner reads them). */
export function checkFigures(items, board) {
  const out = [], paths = board?.paths ?? [], texts = board?.texts ?? [];
  if (!Array.isArray(items)) return out;
  const figures = figuresOf(items);
  // regular: a figure with a shape of five or more sides whose sides come out equal under some one-way stretch was
  // meant regular; drawn unequal, it was stretched (by the grid or by the planner itself).
  const judged = new Set();
  for (const f of figures) {
    const drawn = shapeSides(items.map((it, i) => {
      const p = f.items.has(i) && ["polygon", "polyline"].includes(it?.type) && paths.find((q) => q.item === i);
      return p ? { type: p.closed ? "polygon" : "polyline", points: p.pts } : null;
    }), f);
    if (!drawn.some((sd) => sd.length >= 5)) continue;
    judged.add(f);
    const now = unevenness(drawn, 1, 1);
    let best = now;
    for (let k = 0.4; k <= 2.5; k += 0.01) best = Math.min(best, unevenness(drawn, 1, k));
    if (now > 0.1 && best < 0.05) out.push({ rule: "shape", item: Math.min(...f.items) + 1, detail: `regular shape drawn stretched: its sides differ by ${say(now * 100)}%, equal under a one-way stretch` });
  }
  // shape: within each figure not judged above, distances between drawn corners against the planner's.
  for (const f of figures.filter((g) => !judged.has(g))) {
    const pairs = [...f.items].flatMap((i) => corners(items[i], paths, i).map((c) => [...c, i]));
    const ratios = [];
    for (let a = 0; a < pairs.length; a++) for (let b = a + 1; b < pairs.length; b++) {
      const d = dist(pairs[a][0], pairs[b][0]);
      if (d > 5) ratios.push(dist(pairs[a][1], pairs[b][1]) / d);
    }
    if (ratios.length < 2) continue;
    const spread = Math.max(...ratios) / Math.min(...ratios);
    if (spread > 1.03) out.push({ rule: "shape", item: Math.min(...f.items) + 1, detail: `figure drawn out of proportion: its distances stretch ${say((spread - 1) * 100)}% more one way than another` });
  }
  // arc: the drawn ends on the corners drawn at its from and to.
  items.forEach((it, i) => {
    if (!["arc", "angle"].includes(it?.type) || it.type === "angle" || !pair(it.from) || !pair(it.to) || fin(it.r)) return;
    const arc = paths.find((p) => p.item === i && !p.closed);
    if (!arc) return;
    const spots = items.flatMap((o, j) => (j === i ? [] : corners(o, paths, j))).map((c) => c);
    for (const [end, want] of [[arc.pts[0], it.from], [arc.pts.at(-1), it.to]]) {
      const at = spots.filter((c) => dist(c[0], want) < 3).map((c) => c[1]);
      if (!at.length) continue;
      const miss = Math.min(...at.map((q) => dist(q, end)));
      if (miss > 3) out.push({ rule: "arc", item: i + 1, detail: `arc ends ${say(miss)} px from the corner [${want}] it was given` });
    }
  });
  // clear: labels off strokes, points and text; figures off the working.
  const inFigure = new Set(figures.flatMap((f) => [...f.items])), axes = new Set(items.flatMap((it, i) => (it?.type === "axes" ? [i] : [])));
  items.forEach((it, i) => { if (it?.type === "axes") inFigure.add(i); else if (it?.on === "axes") inFigure.add(i); });
  const label = (t) => t.lines.length === 1 && [...t.lines[0]].length <= 8 && (t.label === true || items[t.item]?.type !== "text" || inFigure.has(t.item));
  for (const t of texts.filter(label)) {
    const c = clashes(t, paths, texts, { axes });
    const hits = [...new Set([...c.paths.map((p) => p.item + 1), ...c.texts.map((o) => o.item + 1)])];
    if (hits.length) out.push({ rule: "clear", item: t.item + 1, detail: `label "${t.lines[0]}" touches item(s) ${hits.join(", ")}` });
  }
  for (const t of texts.filter((x) => !label(x) && x.lines.length > 1)) {
    const b = inkBox(t), m = t.size * 0.2, r = { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }, hit = paths.filter((p) => inFigure.has(p.item) && pathHits(p, r));
    if (hit.length) out.push({ rule: "clear", item: t.item + 1, detail: `figure item(s) ${[...new Set(hit.map((p) => p.item + 1))].join(", ")} run into the text` });
  }
  const dots = dotsOf(paths);
  for (const t of texts.filter((x) => x.label === true && dots.has(x.item))) {
    const b = inkBox(t), mine = away(b, dots.get(t.item)), other = [...dots].find(([i, d]) => i !== t.item && away(b, d) <= mine + t.size * 0.5);
    if (other) out.push({ rule: "near", item: t.item + 1, detail: `label "${t.lines[0]}" sits as near item ${other[0] + 1}'s point as its own` });
    else if (mine > t.size * 2) out.push({ rule: "near", item: t.item + 1, detail: `label "${t.lines[0]}" is ${Math.round(mine)} px from its point` });
  }
  items.forEach((it, i) => {
    if (it?.type !== "polygon" || !Array.isArray(it.labels)) return;
    const p = paths.find((q) => q.item === i && q.closed), mine = texts.filter((t) => t.item === i);
    if (!p) return;
    const corners = p.pts.slice(0, -1);
    it.labels.slice(0, corners.length).forEach((name, k) => {
      const t = name && mine.find((x) => x.lines[0] === String(name));
      if (!t) return;
      const b = inkBox(t), own = away(b, corners[k]), j = corners.findIndex((c, n) => n !== k && away(b, c) < own - t.size * 0.3);
      if (j >= 0) out.push({ rule: "vertex", item: i + 1, detail: `label "${name}" sits nearer corner ${it.labels[j] ?? j + 1} than its own` });
    });
  });
  return out;
}
