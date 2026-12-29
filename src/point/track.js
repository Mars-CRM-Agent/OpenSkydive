// Places along a path from their values (data-items.js): a falling ball at 0, 5, 20 and 45 m, a number line, a timeline.
// The planner's own drawing had the places at equal distances, no numbers, or a line in two pieces (macOS, 2026-12-26).
// Here every place stands at its value's distance, with its name on one side, its value on the other, and the stretches
// that matter as double arrows beside them. Names too close to each other move apart and keep a thin line to their dot.
import { textWidth } from "./board.js";
import { wrapLines } from "./place-note.js";
import { colour, INK, kit, LINE, number, shown, STRONG } from "./plot-kit.js";

const flat = (v) => shown(v).replace(/\s+/g, "").replace(/[-–—]/g, "−").toLowerCase(); // "A(-3)" says −3
// Values that do not fit on one row break after a comma: "t = 1s, v" and "= 20m/s" was hard to read, "t = 0 s (v" and "=0)" too (macOS, 2026-12-27).
const packed = (l, s, room) => l.split(/(?<=[,，]\s*)(?=[A-Za-zΔ][^\s=,，]{0,4}\s*=)|(?<=\s)(?=[(（])/).reduce((rows, p) => { if (rows.length && textWidth((rows.at(-1) + p).trimEnd(), s) <= room) rows[rows.length - 1] += p; else rows.push(p); return rows; }, []).map((r) => r.trimEnd());
const lined = (t, s, room) => packed(shown(t), s, room).flatMap((l) => wrapLines([l], s, room)).filter(Boolean);
const widest = (ls, s) => Math.max(0, ...ls.map((l) => textWidth(l, s)));

// Each stop with its name and its value, the value left out where the name says it ("t=1 s (5 m)").
function stopsOf(t, s, room) {
  return t.stops.map((q) => {
    const value = `${number(q.at)}${t.unit ? ` ${t.unit}` : ""}`, name = q.label && lined(q.label, s, room);
    const own = q.label && /^([^(（]+)[(（]\s*([^()（）]+?)\s*[)）]\s*$/.exec(shown(q.label));
    if (own && !t.bare && [flat(number(q.at)), flat(value)].includes(flat(own[1]))) return { at: q.at, name: lined(own[2], s, room), value }; // "20 (t=2 s)" at 20 m says its value twice
    const said = q.label && (says(flat(q.label), flat(value)) || flat(q.label) === flat(number(q.at)) || (q.at === 0 && /[hsxy]\s*=\s*0(?![.\d])/i.test(q.label)));
    return { at: q.at, name: name || [], value: said || t.bare ? "" : value };
  });
}

// Is the value in the name? "20m" is not in "v=20m/s": the place at 20 m stood without its number (macOS, 2026-12-27).
const says = (name, value) => { for (let i = name.indexOf(value); i >= 0; i = name.indexOf(value, i + 1)) if (!/[\d.]/.test(name[i - 1] ?? "") && !/[/²³\d]/.test(name[i + value.length] ?? "")) return true; return false; };

// Spans that overlap stand in lanes of their own, the shortest nearest the path.
function lanesOf(spans) {
  const lanes = [];
  for (const s of [...spans].sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from))) {
    const lo = Math.min(s.from, s.to), hi = Math.max(s.from, s.to);
    let lane = lanes.find((l) => l.every((o) => hi <= o.lo || lo >= o.hi));
    if (!lane) lanes.push((lane = []));
    lane.push({ ...s, lo, hi });
  }
  return lanes;
}

/** Centres moved apart to `need[i]` (half of each neighbour's own), kept in order and between a and b. */
export function spread(at, need, a, b) {
  const y = [...at], n = y.length, dist = (i) => (need[i] + need[i + 1]) / 2;
  y[0] = Math.max(y[0], a + need[0] / 2);
  for (let i = 1; i < n; i++) y[i] = Math.max(y[i], y[i - 1] + dist(i - 1));
  y[n - 1] = Math.min(y[n - 1], b - need[n - 1] / 2);
  for (let i = n - 2; i >= 0; i--) y[i] = Math.min(y[i], y[i + 1] - dist(i));
  return y;
}

const upright = (t) => t.dir === "down" || t.dir === "up";

// An upright track's names set [names, stretches] letters wide: in a narrow room they take more rows. At one width only, the
// track went under the words, 45, 40 and 25 m squeezed into a fifth of its height (macOS, 2026-12-27).
const WIDTHS = [[11, 8], [8, 6.5], [6.5, 5.5]];
function setUpright(t, size, k, [names, spans]) {
  const st = stopsOf(t, size, size * names), g = 14 * k, across = widest(st.map((q) => q.value), size) + widest(st.flatMap((q) => q.name), size) + 3 * g + lanesOf(t.spans).reduce((w, l) => w + g * 2 + widest(l.flatMap((s) => lined(s.label, size, size * spans)), size), 0);
  return { st, across, spans, rows: st.reduce((h, q) => h + Math.max(1, q.name.length), 0) * size * LINE };
}

/** The least and the wanted size of a track at a letter size, in screen units. */
export function trackSize(t, size, k) {
  const n = t.stops.length, lanes = lanesOf(t.spans), g = 14 * k;
  if (upright(t)) {
    const [wide, mid, narrow] = WIDTHS.map((q) => setUpright(t, size, k, q));
    return { minW: narrow.across + size, minH: Math.max(130 * k, wide.rows + size * 3), w: mid.across + size, h: Math.max(330 * k, mid.rows + size * 3), maxW: wide.across + size * 4, maxH: 520 * k };
  }
  const room = size * 6, st = stopsOf(t, size, room), across = st.reduce((w, q) => w + Math.max(widest(q.name, size), textWidth(q.value, size)) + size * 0.8, 0) + textWidth(nameOf(t), size) + 3 * g;
  const h = (Math.max(0, ...st.map((q) => q.name.length)) + 1) * size * LINE + 4 * g + lanes.reduce((v, l) => v + g + Math.max(1, ...l.map((s) => lined(s.label, size, room * 1.6).length)) * size * LINE, 0);
  return { minW: Math.max(200 * k, across), minH: h, w: Math.max(460 * k, across), h, maxW: Math.max(700 * k, across), maxH: h };
}

const nameOf = (t) => shown(t.name && t.unit && !t.name.includes(t.unit) ? `${t.name} (${t.unit})` : t.name);

/** {paths, texts} of a track in room {x, y, w, h}. */
export function drawTrack(t, room, { item = 0, size = 16, k = 1 } = {}) {
  const d = kit(room, { item, k, size }), ink = colour(t.color && !/red/i.test(t.color) ? t.color : null, INK), strong = colour(null, STRONG), g = 14 * k, down = upright(t), back = t.dir === "up" || t.dir === "left";
  const all = down && WIDTHS.map((q) => setUpright(t, size, k, q)), one = all && (all.find((q) => q.across + size <= room.w + 1 && q.rows + size * 2 <= room.h) ?? all.at(-1));
  const st = one ? one.st : stopsOf(t, size, size * 6), lanes = lanesOf(t.spans), lo = st[0].at, hi = st.at(-1).at, name = nameOf(t), row = size * LINE;
  // Along the path: from its first place to its last, then a little further to the arrow's tip.
  const half = Math.max(widest(st.at(-1).name, size), textWidth(st.at(-1).value, size)) / 2; // the last label ends beyond its dot, the track's name after it
  const ends = (q) => Math.max(row / 2, 6 * k), far = 24 * k + (down && name ? row : 0), a = (down ? room.y : room.x) + (down ? (back ? far : ends()) : Math.max(8 * k, widest(st[0].name, size) / 2, textWidth(st[0].value, size) / 2)), b = (down ? room.y + room.h : room.x + room.w) - (down ? (back ? ends() : far) : Math.max(24 * k, half) + (name ? textWidth(name, size) + g : 0));
  const pos = (v) => { const f = (v - lo) / (hi - lo); return back ? b - f * (b - a) + (down ? 0 : 0) : a + f * (b - a); };
  const tip = back ? a - (down ? 22 : 6) * k : b + 22 * k, tail = back ? b : a, sorted = [...st].sort((p, q) => pos(p.at) - pos(q.at));
  if (down) {
    const vw = widest(st.map((q) => q.value), size), nw = widest(st.flatMap((q) => q.name), size), used = one.across, broad = size * one.spans;
    const x = room.x + Math.max(0, (room.w - used) / 2) + vw + g;
    d.arrow([x, tail], [x, tip], ink);
    const y = spread(sorted.map((q) => pos(q.at)), sorted.map((q) => Math.max(1, q.name.length) * row), room.y + (name && back ? row : 0), room.y + room.h - (name && !back ? row : 0));
    sorted.forEach((q, i) => {
      const p = pos(q.at), off = Math.abs(y[i] - p) > size * 0.35;
      d.dot(x, p, ink);
      if (off) for (const s of [q.name.length ? 1 : 0, q.value ? -1 : 0]) if (s) d.stroke([[x + s * 5 * k, p], [x + s * (g - 3 * k), y[i]]], ink, { width: 1.2 * k });
      if (q.name.length) d.label(q.name, [{ x: x + g, y: y[i], ax: 0 }], ink);
      if (q.value) d.label([q.value], [{ x: x - g, y: y[i], ax: 1 }], ink);
    });
    if (name) d.label([name], [{ x, y: back ? tip - 2 * k : tip + 2 * k, ay: back ? 1 : 0 }, { x: x - g, y: back ? tip - 2 * k : tip + 2 * k, ax: 0, ay: back ? 1 : 0 }, { x: x + g, y: tip, ax: 0 }], ink);
    let sx = x + g + nw + g;
    for (const l of lanes) {
      for (const s of l) { const m = (pos(s.lo) + pos(s.hi)) / 2; both(d, [sx, pos(s.lo)], [sx, pos(s.hi)], strong, k); if (s.label) d.label(lined(s.label, size, broad), [{ x: sx + g * 0.7, y: m, ax: 0 }], strong); }
      sx += 2 * g + widest(l.flatMap((s) => lined(s.label, size, broad)), size);
    }
  } else {
    const above = Math.max(0, ...st.map((q) => q.name.length)) * row, used = above + row + 2 * g + lanes.reduce((v, l) => v + g + Math.max(1, ...l.map((s) => lined(s.label, size, size * 9.6).length)) * row, 0);
    const y = room.y + Math.max(0, (room.h - used) / 2) + above + g;
    d.arrow([tail, y], [tip, y], ink);
    const x = spread(sorted.map((q) => pos(q.at)), sorted.map((q) => Math.max(widest(q.name, size), textWidth(q.value, size)) + size * 0.6), room.x, name ? b + Math.max(24 * k, half + size * 0.3) : room.x + room.w);
    sorted.forEach((q, i) => {
      const p = pos(q.at), off = Math.abs(x[i] - p) > size * 0.8;
      d.dot(p, y, ink);
      if (off) for (const s of [q.name.length ? -1 : 0, q.value ? 1 : 0]) if (s) d.stroke([[p, y + s * 5 * k], [p + (x[i] - p) * 0.8, y + s * (g - 5 * k)]], ink, { width: 1.2 * k });
      if (q.name.length) d.label(q.name, [{ x: x[i], y: y - g * 0.8, ay: 1 }], ink);
      if (q.value) d.label([q.value], [{ x: x[i], y: y + g * 0.6, ay: 0 }], ink);
    });
    if (name) d.label([name], [{ x: Math.max(back ? b + g : tip + g * 0.5, b + half + g * 0.6), y, ax: 0 }], ink);
    let sy = y + g + row + g * 0.6;
    for (const l of lanes) {
      const rows = l.map((s) => lined(s.label, size, Math.max(size * 5, Math.min(size * 9.6, Math.abs(pos(s.hi) - pos(s.lo))))));
      l.forEach((s, i) => { both(d, [pos(s.lo), sy], [pos(s.hi), sy], strong, k); if (s.label) d.label(rows[i], [{ x: (pos(s.lo) + pos(s.hi)) / 2, y: sy + g * 0.5, ay: 0 }], strong); });
      sy += g + Math.max(1, ...rows.map((r) => r.length)) * row;
    }
  }
  return { paths: d.paths, texts: d.texts };
}

// A double arrow between two places.
function both(d, a, b, color, k) {
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  d.arrow(m, a, color, { width: 2.2 * k }); d.arrow(m, b, color, { width: 2.2 * k });
}
