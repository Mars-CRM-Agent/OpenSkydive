// A graph from its data (data-items.js), drawn into a room of the screen: scale, axes from the origin, the line at its
// own values, a number at each turning point with dashed guides to the axes, or round steps on a curve. Everything
// stays inside the room; labels keep off the line, the guides and each other (plot-kit.js).
import { textWidth } from "./board.js";
import { missOf } from "./graph-formula.js";
import { colour, INK, kit, LINE, number, shown, STRONG } from "./plot-kit.js";

const TURNS = 6; // points of a line up to which each is a turning point with its numbers
const uniq = (v) => [...new Set(v.map((x) => Math.round(x * 1e9) / 1e9))];

// From the least to the most, with 0 when it is near enough to belong to the scale (years do not start at 0).
function range(v) {
  let lo = Math.min(...v), hi = Math.max(...v);
  if (lo > 0 && lo <= hi * 0.6) lo = 0;
  if (hi < 0 && hi >= lo * 0.6) hi = 0;
  if (hi - lo < 1e-9) { if (hi > 0) lo = 0; else if (lo < 0) hi = 0; else hi = 1; }
  return { lo, hi, zero: lo <= 0 && hi >= 0 ? 0 : lo };
}

/** Round steps between two values, `n` or so of them. */
export function steps(lo, hi, n = 5) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999), out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.round(v * 1e9) / 1e9);
  return out;
}

const pointsOf = (g) => [...g.lines.flatMap((l) => l.points), ...g.marks.map((m) => [m.x, m.y])];
const turning = (g) => g.lines.every((l) => l.points.length <= TURNS);

/** The least and the wanted size of a graph at a letter size, in screen units. */
export const chartSize = (g, size, k) => ({ minW: 170 * k + size * 4, minH: 110 * k + size * 4, w: 430 * k, h: 290 * k, maxW: 640 * k, maxH: 440 * k });

/** {paths, texts} of a graph in room {x, y, w, h}. paper: what an open point is filled with. */
export function drawChart(g, room, { item = 0, size = 16, k = 1, paper = "#FFFFFF" } = {}) {
  const d = kit(room, { item, k, size }), all = pointsOf(g), X = range(all.map((p) => p[0])), Y = range(all.map((p) => p[1])), key = turning(g);
  const cross = crossings(g);
  const xs = cross ? cross.x : uniq([...g.lines.flatMap((l) => l.points.map((p) => p[0])), ...(key ? g.marks.map((m) => m.x) : [])]), ys = cross ? cross.y : uniq([...g.lines.flatMap((l) => l.points.map((p) => p[1])), ...(key ? g.marks.map((m) => m.y) : [])]);
  const tx = (key && xs.length <= 8 ? xs : steps(X.lo, X.hi)).filter((v) => v !== X.zero), ty = (key && ys.length <= 8 ? ys : steps(Y.lo, Y.hi, 4)).filter((v) => v !== Y.zero);
  const xname = shown(g.xAxis.text), yname = shown(g.yAxis.text), gap = size * 0.4, wide = (v) => textWidth(number(v), size), tick = 4 * k, over = 16 * k;
  // Round the plot: the numbers left of the upright axis, the names at the arrows' ends, a row of numbers below.
  const left = X.zero === X.lo ? Math.max(0, ...ty.map(wide), wide(Y.zero)) + gap + tick : size * 0.8, nameW = textWidth(xname, size) + gap, low = room.w - left - nameW - over < 300 * k && Y.zero === Y.lo, right = low ? Math.max(over + gap, size) : nameW + over, top = size * LINE + gap + over, foot = Y.zero === Y.lo ? size * LINE * (low ? 2 : 1) + gap + tick : size * 0.8;
  let W = Math.max(20, room.w - left - right), H = Math.max(20, room.h - top - foot), ux = W / (X.hi - X.lo), uy = H / (Y.hi - Y.lo);
  // A function of plain numbers keeps one unit both ways while that costs little: a slope of 1 looks like one.
  if (!g.xAxis.unit && !g.yAxis.unit && ux / uy < 2.6 && uy / ux < 2.6) { ux = uy = Math.min(ux, uy); W = ux * (X.hi - X.lo); H = uy * (Y.hi - Y.lo); }
  else if (H > W) { H = W; uy = H / (Y.hi - Y.lo); } // a tall narrow graph is hard to read
  const ox = room.x + left - X.lo * ux, oy = room.y + top + Y.hi * uy, at = ([x, y]) => [ox + x * ux, oy - y * uy], cx = ox + X.zero * ux, cy = oy - Y.zero * uy;
  const axis = colour(null, INK), strong = colour(g.color && !/blue/i.test(g.color) ? g.color : null, STRONG), hues = [strong, colour("green"), colour("purple"), colour("orange")];
  const x0 = X.lo < X.zero ? room.x + left - 6 * k : cx, y0 = Y.lo < Y.zero ? cy + (Y.zero - Y.lo) * uy + 6 * k : cy;
  d.arrow([x0, cy], [room.x + left + W + over, cy], axis);
  d.arrow([cx, y0], [cx, room.y + top - over], axis);
  const smooth = !g.xAxis.unit && !g.yAxis.unit;
  const curves = g.lines.map((l, i) => d.stroke(smooth ? rounded(l.points.map(at)) : l.points.map(at), colour(l.color && !/blue/i.test(l.color) ? l.color : null, hues[i % hues.length]), l.dashed ? { dash: true } : {}));
  if (key) guides(g, { d, at, cx, cy, X, Y, axis, k });
  for (const m of g.marks) d.dot(...at([m.x, m.y]), strong, m.open ? paper : undefined);
  // Numbers: the ends first, then the rest where they fit; one that has no free place is left out, its tick stays.
  const ends = (v) => [...v].sort((a, b) => (b === Math.max(...v)) - (a === Math.max(...v)) || (b === Math.min(...v)) - (a === Math.min(...v)));
  d.label([yname], [{ x: cx, y: room.y + top - over - gap * 0.5, ax: 0.5, ay: 1 }, { x: Math.max(cx, room.x), y: room.y + top - over - gap * 0.5, ax: 0, ay: 1 }, { x: room.x, y: room.y, ax: 0, ay: 0 }], axis);
  // In a narrow room its name goes under the numbers, so the plot has the width.
  d.label([xname], [low ? { x: Math.min(room.x + room.w, room.x + left + W + over + gap), y: cy + tick + size * LINE, ax: 1, ay: 0 } : { x: room.x + left + W + over + gap, y: cy, ax: 0, ay: 0.5 }], axis);
  // A mark on an axis named by its own value ("20" at (0, 20)) has the axis's number already.
  const said = (m) => { const v = Number.parseFloat(shown(m.label).replace("−", "-")); return /^\s*[-−]?[\d.]+\s*(?:[a-zA-Z/²³]+|)\s*$/.test(shown(m.label)) && ((m.y === Y.zero && m.x === v && tx.includes(v)) || (m.x === X.zero && m.y === v && ty.includes(v)) || (v === 0 && m.x === X.zero && m.y === Y.zero)); };
  // So has a point named by its own place, "(0.5, 20)": three of them stood round a graph that had every number (macOS, 2026-12-27).
  const placed = (m) => { const p = /^\s*[(（]\s*([-−]?[\d.]+)[^,，\d]*[,，]\s*([-−]?[\d.]+)[^\d)）]*[)）]\s*$/.exec(shown(m.label))?.slice(1).map((v) => Number(v.replace("−", "-"))); return p && p[0] === m.x && p[1] === m.y && (m.x === X.zero || tx.includes(m.x)) && (m.y === Y.zero || ty.includes(m.y)); };
  for (const m of g.marks) if (m.label && !said(m) && !placed(m)) d.label([shown(m.label)], round(at([m.x, m.y]), size, k), strong);
  for (const v of ends(tx)) { const [x] = at([v, 0]); d.stroke([[x, cy - tick], [x, cy + tick]], axis); d.label([number(v)], [{ x, y: cy + tick + 1, ay: 0 }, { x: x + size * 0.2, y: cy + tick + 1, ax: 0, ay: 0 }, { x: x - size * 0.2, y: cy + tick + 1, ax: 1, ay: 0 }, { x, y: cy - tick - 1, ay: 1 }], axis, { must: false }); }
  for (const v of ends(ty)) { const y = at([0, v])[1]; d.stroke([[cx - tick, y], [cx + tick, y]], axis); d.label([number(v)], [...[0, -0.55, 0.55, -0.9, 0.9].flatMap((f) => (f && !cross ? [] : [{ x: cx - tick - gap * 0.6, y: y + f * size, ax: 1 }, { x: cx + tick + gap * 0.6, y: y + f * size, ax: 0 }]))], axis, { must: false }); } // a line through the axis: its number beside it, off the line
  const o = X.zero === 0 && Y.zero === 0;
  if (o) d.label(["O"], [{ x: cx - gap, y: cy + 1, ax: 1, ay: 0 }, { x: cx + gap, y: cy + 1, ax: 0, ay: 0 }, { x: cx - gap, y: cy - 1, ax: 1, ay: 1 }], axis, { must: false });
  else { d.label([number(X.zero)], [{ x: cx, y: cy + tick, ay: 0 }], axis, { must: false }); d.label([number(Y.zero)], [{ x: cx - tick - gap * 0.6, y: cy, ax: 1 }], axis, { must: false }); }
  g.lines.forEach((l, i) => { if (l.label) d.label([shown(l.label)], beside(curves[i], size), d.paths.find((p) => p.pts === curves[i]).color, { must: false }); });
  // A curve drawn from its formula is checked against it where it was drawn, mapped back by the scale (graph-formula.js).
  const miss = g.lines.flatMap((l, i) => (l.formula && missOf(l.formula, curves[i], ([px, py]) => [(px - ox) / ux, (oy - py) / uy], Y.hi - Y.lo) > 0.03 ? [`the curve drawn does not follow ${shown(l.label) || l.formula}`] : []));
  return { paths: d.paths, texts: d.texts, ...(miss.length && { miss }) };
}

// A straight line of plain numbers says where it meets the axes: its own two ends, (−0.5, −5) and (4.5, 5), are any two points (macOS, 2026-12-27).
function crossings(g) {
  const p = g.lines.length === 1 && g.lines[0].points;
  if (!p || p.length !== 2 || g.marks.length || g.xAxis.unit || g.yAxis.unit) return null;
  const [[x0, y0], [x1, y1]] = p, r = (v) => Math.round(v * 100) / 100, x = r(x0 - (y0 * (x1 - x0)) / (y1 - y0)), y = r(y0 - (x0 * (y1 - y0)) / (x1 - x0)), within = (v, a, b) => Number.isFinite(v) && v !== 0 && v >= Math.min(a, b) && v <= Math.max(a, b);
  return within(x, x0, x1) && within(y, y0, y1) ? { x: [x], y: [y] } : null;
}

// Dashed lines from each turning point to the axes, but not along the line itself.
function guides(g, { d, at, cx, cy, X, Y, axis, k }) {
  if (crossings(g)) return;
  const segs = g.lines.flatMap((l) => l.points.slice(1).map((p, i) => [l.points[i], p])), done = new Set();
  const covered = (i, v, a, b) => segs.some(([p, q]) => p[i] === v && q[i] === v && Math.min(p[1 - i], q[1 - i]) <= Math.min(a, b) && Math.max(p[1 - i], q[1 - i]) >= Math.max(a, b));
  for (const [x, y] of [...g.lines.flatMap((l) => l.points), ...g.marks.map((m) => [m.x, m.y])]) {
    if (x === X.zero || y === Y.zero || done.has(`${x},${y}`) || done.size >= 8) continue;
    done.add(`${x},${y}`);
    const [px, py] = at([x, y]);
    if (!covered(0, x, y, Y.zero)) d.stroke([[px, py], [px, cy]], axis, { dash: true, width: 1.6 * k });
    if (!covered(1, y, x, X.zero)) d.stroke([[px, py], [cx, py]], axis, { dash: true, width: 1.6 * k });
  }
}

// A function's curve through its points, without corners (Catmull-Rom): a planner gives one point per 0.2 or so.
function rounded(p) {
  if (p.length < 7) return p;
  const out = [p[0]], n = Math.max(2, Math.min(6, Math.ceil(160 / p.length)));
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], e = p[Math.min(p.length - 1, i + 2)];
    for (let j = 1; j <= n; j++) { const t = j / n; out.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - e[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + e[q]) * t ** 3))); }
  }
  return out;
}

// Places round a point, the near ones first.
const round = ([x, y], s, k) => [7 * k, 7 * k + s, 7 * k + s * 2].flatMap((g) => [[g, -g, 0, 1], [-g, -g, 1, 1], [g, g, 0, 0], [-g, g, 1, 0], [g + s * 0.4, 0, 0, 0.5], [0, -g - s * 0.3, 0.5, 1], [-g - s * 0.4, 0, 1, 0.5], [0, g + s * 0.3, 0.5, 0]].map(([dx, dy, ax, ay]) => ({ x: x + dx, y: y + dy, ax, ay })));

// Places for a line's own name: beside its longest stretch, on the outer side first, then at its end.
function beside(pts, s) {
  const out = [], spots = [0.93, 0.07, 0.8, 0.2, 0.65, 0.35, 0.5].map((f) => Math.min(pts.length - 2, Math.floor(f * (pts.length - 1))));
  const long = pts.slice(1).map((q, i) => ({ i, l: Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]) })).sort((a, b) => b.l - a.l)[0].i;
  for (const gap of [0.5, 1.2, 2.2]) for (const i of pts.length <= TURNS ? [long, ...spots] : spots) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], x = (ax + bx) / 2, y = (ay + by) / 2, up = (bx - ax) * (by - ay) > 0; // falling on the screen: the free side is up and right
    for (const [sx, sy] of up ? [[1, -1], [-1, 1]] : [[-1, -1], [1, 1]]) out.push({ x: x + sx * s * gap, y: y + sy * s * gap * 0.5, ax: sx > 0 ? 0 : 1, ay: sy > 0 ? 0 : 1 });
  }
  return out;
}
