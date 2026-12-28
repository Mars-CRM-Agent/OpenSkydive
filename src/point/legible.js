// Marks people can read on whatever they lie on (docs/screen-board.md). The default blue has a contrast of 3.4 on a grey
// chat page, 2.5 on a green bubble and 1.1 on a mid grey: "the blue is not clear" (macOS, 2026-12-25). Here each text and
// stroke is measured against the page's own pixels under it. Too faint: the same hue, darker or lighter, until text
// reaches 4.5:1 and a line 3:1. No one colour does on a picture or a pattern: the text gets a plain plate under it, the
// line a plain casing round it.
import { bounds, textCorners } from "./board.js";
import { isNote, limitOf, printShare } from "./check.js";
import { decodePng } from "../executor/native/png.js";

const MIN_TEXT = 4.5, MIN_LINE = 3, DARK = 0.18;
const CROSSED = 0.25; // of a line may run over letters, of an answer over its blank's own line: neither is the page's colour
// The least a mark on a page and a sentence beside it are drawn at, in points (the 2.6 and 14.4 of before were thin and small).
const LINE_WIDTH = 3.4, NOTE_SIZE = 16;
const BLUE = "#0A84FF";
const PLATE = { light: "#FFFFFF", dark: "#1C1C1E" }, EDGE = { "#FFFFFF": "#C7C7CC", "#1C1C1E": "#48484A" };
const lin = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lumOf = (r, g, b) => 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The contrast a colour keeps on all but `skip` of the given page luminances. */
export function worst(color, page, skip = 0.05) {
  const l = lumOf(...rgb(color)), all = page.map((p) => ratio(l, p)).sort((a, b) => a - b);
  return all.length ? all[Math.floor(all.length * skip)] : 21;
}

/** A colour and its darker and lighter tones, nearest first. */
export function tones(color) {
  const c = rgb(color), out = [color];
  for (let n = 1; n <= 20; n++) for (const end of [0, 255]) out.push(`#${c.map((v) => Math.round(v + ((end - v) * n) / 20).toString(16).padStart(2, "0")).join("").toUpperCase()}`);
  return out;
}

/** The nearest tone of a colour that reads at `min` on the page; null for none. */
export const toned = (color, page, min, skip) => tones(color).find((c) => worst(c, page, skip) >= min) ?? null;

// Light and dark places side by side (a photo, a pattern): no one colour reads on all of it. Letters under a line are few.
function patterned(page) {
  const v = [...page].sort((a, b) => a - b), at = (q) => v[Math.min(v.length - 1, Math.floor(v.length * q))];
  return v.length > 0 && ratio(at(0.15), at(0.85)) > 1.8;
}


// Page luminances at screen points; points off the picture are left out.
function pageAt(look, img, points) {
  const s = look.display.width / img.width, out = [];
  for (const [x, y] of points) {
    const px = Math.round((x - look.display.x) / s), py = Math.round((y - look.display.y) / s);
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
    const i = (py * img.width + px) * 4;
    out.push(lumOf(img.data[i], img.data[i + 1], img.data[i + 2]));
  }
  return out;
}

const inBox = (b, step) => { const out = []; for (let y = b.y; y <= b.y + b.h; y += step) for (let x = b.x; x <= b.x + b.w; x += step) out.push([x, y]); return out; };
const along = (pts, step) => pts.slice(1).flatMap((q, i) => { const p = pts[i], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step)); return Array.from({ length: n }, (_, k) => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]); });
const middle = (v) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 1;

/** Sentences (check.js isNote) up to NOTE_SIZE where the page round them has the room. Returns their item numbers. */
export function readableSize(look, texts, area = null) {
  const min = NOTE_SIZE * (look?.dpi ?? 1), done = [];
  if (!look?.grid) return done;
  for (const t of texts) {
    if (!isNote(t) || t.size >= min) continue;
    const big = { ...t, size: min }, box = bounds(textCorners(big));
    const inside = !area || (box.x >= area.x0 && box.y >= area.y0 && box.x + box.w <= area.x1 && box.y + box.h <= area.y1);
    const meets = texts.some((o) => { if (o === t) return false; const q = bounds(textCorners(o)); return box.x < q.x + q.w && q.x < box.x + box.w && box.y < q.y + q.h && q.y < box.y + box.h; });
    if (inside && !meets && printShare(look, box, big) <= Math.min(0.05, limitOf(big))) { t.size = min; done.push(t.item); }
  }
  return done;
}

/** A rounded rectangle as a closed line. */
export function plate({ x, y, w, h }, r) {
  const c = [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]];
  return c.flatMap(([cx, cy, a]) => [0, 30, 60, 90].map((d) => { const t = ((a + d) * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)].map((v) => Math.round(v * 10) / 10); }));
}

/**
 * Recolours paths and texts in place where the page makes them hard to read. Returns {casings, plates}: closed or open
 * strokes to draw before the marks, and plates to draw after them, under the text. A look without its picture changes
 * nothing. figure: items of a maths figure, which keep their line width. print: the printed lines, none when not read: a
 * plate over none of them settles its text (t.plate, check.js). A pattern counts as ink, and a note that could be read was
 * sent back twice and ended somewhere worse (Windows, 2026-12-26).
 */
export function makeLegible(look, paths, texts, { figure = new Set(), print = null } = {}) {
  const out = { casings: [], plates: [] };
  if (!look?.png) return out;
  const img = decodePng(look.png), k = look.dpi ?? 1, inks = new Map();
  // What lies under each item's strokes, and under each text. An item is one thing: an arrow's head keeps its shaft's tone.
  for (const p of paths) {
    if (p.fill) continue;
    if (!figure.has(p.item)) p.width = Math.max(p.width, LINE_WIDTH * k);
    const key = `${p.item} ${p.color}`; // a graph has its axes in one colour and its line in another
    const m = inks.get(key) ?? { min: MIN_LINE, skip: CROSSED, color: p.color, page: [], paths: [], texts: [] };
    m.page.push(...(p.ground ? [lumOf(...rgb(p.ground))] : pageAt(look, img, along(p.pts, 3 * k)))); m.paths.push(p);
    inks.set(key, m);
  }
  // An arrow's head and the dots on a line go with their stroke: they stayed white on a white page (macOS, 2026-12-27).
  for (const p of paths) if (p.fill) { const m = inks.get(`${p.item} ${p.color}`); if (m) (m.fills ??= []).push(p); }
  const all = [...inks.values()];
  for (const t of texts) {
    const page = t.ground ? [lumOf(...rgb(t.ground))] : pageAt(look, img, inBox(bounds(textCorners(t)), 3 * k));
    all.push({ min: middle(page) < DARK ? 7 : MIN_TEXT, color: t.color, page, paths: [], texts: [t], ...(t.seated && { skip: CROSSED }) });
  }
  for (const m of all) if (m.texts[0]?.plate || (patterned(m.page) && !m.texts[0]?.seated)) {
    const base = middle(m.page) < DARK ? PLATE.dark : PLATE.light;
    m.page = [lumOf(...rgb(base))];
    for (const p of m.paths) out.casings.push({ ...p, color: base, width: p.width + 5 * k });
    for (const t of m.texts) {
      const b = bounds(textCorners(t)), px = 8 * k, py = 5 * k, r = { x: b.x - px, y: b.y - py, w: b.w + 2 * px, h: b.h + 2 * py };
      if (print?.length && !print.some((o) => o.x < r.x + r.w && r.x < o.x + o.w && o.y < r.y + r.h && r.y < o.y + o.h)) t.plate = true;
      out.plates.push({ pts: plate(r, 7 * k), color: EDGE[base], width: k, fill: true, fillColor: base, closed: true, item: t.item });
    }
  }
  // Marks of one colour stay one colour, a box and the words that explain it, when one tone reads on all their pages.
  for (const asked of new Set(all.map((m) => m.color))) {
    // White asked for on a white page became a faint grey: it is no colour there, so the marks take the usual blue (macOS, 2026-12-26).
    const c0 = rgb(asked), same = all.filter((m) => m.color === asked && m.page.length), color = Math.max(...c0) - Math.min(...c0) < 24 && same.some((m) => worst(asked, m.page, m.skip) < 1.6) ? BLUE : asked, one = tones(color).find((c) => same.every((m) => worst(c, m.page, m.skip) >= m.min));
    for (const m of same) for (const d of [...m.paths, ...m.fills ?? [], ...m.texts]) d.color = one ?? toned(color, m.page, m.min, m.skip) ?? d.color;
  }
  return out;
}
