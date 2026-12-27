// Working and figures given as data get a place of their own before anything is drawn (docs/screen-board.md): the free
// area of the page is found first, clear of print, of the browser's toolbar and of OpenSkydive's own windows, then
// divided between the words and the figure, and the letters grow to the page's own size as far as the room allows. Placed one by one,
// the working stood across the graph, the graph over the toolbar and the command bar over the last label, in letters half
// the size of the page's with most of the answer area empty (macOS, 2026-12-26).
import { bounds, buildBoard, textCorners, textWidth } from "./board.js";
import { chartSize, drawChart } from "./chart.js";
import { bgAt } from "./check.js";
import { isData } from "./data-items.js";
import { emptyAreas } from "./look.js";
import { mathText } from "./mathtext.js";
import { setLine, tight, whole } from "./set-line.js";
import { LINE } from "./plot-kit.js";
import { drawSketch, sketchOf, sketchSize } from "./sketch.js";
import { drawStar, starSize } from "./star.js";
import { drawTrack, trackSize } from "./track.js";

const fin = Number.isFinite;
const LEAST = 14, MOST = 30, PLAIN = 20; // letter sizes in points: the least, the most, and a page whose print was not read
// On a wide screen both limits grow with it: 30 on a 5K screen was two thirds of the page's own print (macOS, 2026-12-27).
const wide = (look, k) => Math.max(1, look.display.width / (1720 * k));
const TOOLBAR = 60; // picture pixels at a window's top that are its own
// How much a letter size counts: the page's own size is wanted, and under three quarters of it costs more and more.
// So does a figure's: under seven tenths of what it wants it was a finger high under words of full size (macOS, 2026-12-27).
const figureGood = (v) => 0.45 * v - 0.6 * Math.max(0, 0.7 - v);
const lettersGood = (v) => 0.55 * v - 0.6 * Math.max(0, 0.75 - v);
const PARTS = [0.34, 0.4, 0.46, 0.52, 0.58, 0.64, 0.7, 0.76];
const inside = (b, x, y, m = 0) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The size of the page's own letters, in screen units: the height most of its print by area has. The window's own bar and a
 * notice over it are not the page; counted by letters, the long small line of a browser's hint set it (macOS, 2026-12-26).
 */
export function printSize(words, look) {
  const k = look.dpi ?? 1, w = look.windowImg, s = look.display.width / look.image.width, own = ownBoxes(look);
  const page = (t) => (!w || (inside(w, t[1], t[2]) && t[2] > w.y + TOOLBAR)) && !own.some((b) => inside(b, look.display.x + t[1] * s, look.display.y + t[2] * s));
  const h = (words ?? []).map((l) => ({ n: (l.tokens ?? []).map((t) => t[0]).join("").length, area: (l.tokens ?? []).reduce((v, t) => v + t[3] * t[4], 0), h: Math.max(...(l.tokens ?? []).map((t) => t[4])), t: l.tokens?.[0] })).filter((l) => l.n >= 6 && page(l.t)).sort((a, b) => a.h - b.h);
  let left = h.reduce((v, l) => v + l.area, 0) / 2;
  const mid = h.length >= 2 ? h.find((l) => (left -= l.area) <= 0).h * 0.78 * s : PLAIN * k;
  return Math.max((LEAST + 2) * k, Math.min(MOST * k * wide(look, k), mid));
}

// Rules to write on: not one across most of the page, nor two of one width, the top and bottom of a frame.
// A wide one alone is the top of a frame whose bottom is out of sight, and one in the window's own bar is a tab's.
const bar = (look) => (look.windowImg ? look.display.y + ((look.windowImg.y + TOOLBAR * 0.7) * look.display.width) / look.image.width : -Infinity);
const toWrite = (blanks, look) => blanks.filter((b, i) => b.y > bar(look) && b.x1 - b.x0 < look.display.width * (blanks.some((o, j) => j !== i && Math.abs(o.x0 - b.x0) < 8 && Math.abs(o.x1 - b.x1) < 8) ? 0.6 : 0.4) && !blanks.some((o, j) => j !== i && Math.abs(o.x0 - b.x0) < 8 && Math.abs(o.x1 - b.x1) < 8 && Math.abs(o.y - b.y) > 120)).length;

/** The page's rules without the edges of a window that lies over it, and without a rule that window cuts in two: a dialog's edges were taken for blanks (macOS, 2026-12-27). */
export function pageRules(look, rules) {
  const m = 16 * (look?.dpi ?? 1);
  return rules.filter((b) => !(look?.over ?? []).some(([x0, y0, x1, y1]) => b.y > y0 - m && b.y < y1 + m && b.x0 < x1 + m && b.x1 > x0 - m));
}

/** The look with some of its picture taken: nothing else is placed there. boxes: screen boxes. */
export function taken(look, boxes, { frame = false } = {}) {
  const g = look.grid, s = look.display.width / look.image.width, ink = Uint8Array.from(g.ink), w = look.windowImg;
  const fill = (x0, y0, x1, y1) => { for (let r = Math.max(0, Math.floor(y0 / g.cell)); r < Math.min(g.rows, Math.ceil(y1 / g.cell)); r++) for (let c = Math.max(0, Math.floor(x0 / g.cell)); c < Math.min(g.cols, Math.ceil(x1 / g.cell)); c++) ink[r * g.cols + c] = 1; };
  for (const b of boxes) fill((b.x - look.display.x) / s, (b.y - look.display.y) / s, (b.x + b.w - look.display.x) / s, (b.y + b.h - look.display.y) / s);
  if (frame && w) { const W = look.image.width, H = look.image.height; fill(0, 0, W, w.y + TOOLBAR); fill(0, 0, w.x + 6, H); fill(w.x + w.w - 6, 0, W, H); fill(0, w.y + w.h - 6, W, H); }
  const grid = { ...g, ink };
  return Object.create(look, { grid: { value: grid }, empty: { value: emptyAreas(grid) } });
}

// OpenSkydive's own windows, and any other that lies over the page (a notice, a dialog).
const ownBoxes = (look) => [...(look.own ?? []), ...(look.over ?? [])].map(([x0, y0, x1, y1]) => ({ x: x0 - 6, y: y0 - 6, w: x1 - x0 + 12, h: y1 - y0 + 12 }));

// Free rectangles of the page in screen units, a letter's width inside their edges.
function freeAreas(look) {
  const s = look.display.width / look.image.width, page = taken(look, ownBoxes(look), { frame: true }), m = 12 * (look.dpi ?? 1);
  return emptyAreas(page.grid, { max: 6, minW: 150, minH: 90 }).map((r) => ({ x: look.display.x + r.x * s + m, y: look.display.y + r.y * s + m * 0.7, w: r.w * s - 2 * m, h: r.h * s - 1.4 * m }));
}

// No free area holds it: the part of the window with the least print, and a plate of the page's colour under the drawing.
function leastPrint(look, w, h) {
  const s = look.display.width / look.image.width, d = look.display, v = look.windowImg ?? { x: 0, y: 0, w: look.image.width, h: look.image.height }, own = ownBoxes(look), g = look.grid;
  const area = { x: d.x + v.x * s + 10, y: d.y + (v.y + TOOLBAR) * s, w: v.w * s - 20, h: (v.h - TOOLBAR) * s - 10 }, W = Math.min(w, area.w), H = Math.min(h, area.h);
  let best = null;
  for (let y = area.y; y <= area.y + area.h - H + 1; y += 30) for (let x = area.x; x <= area.x + area.w - W + 1; x += 30) {
    const b = { x, y, w: W, h: H };
    if (own.some((o) => meets(o, b))) continue;
    let n = 0;
    for (let r = Math.floor((y - d.y) / s / g.cell); r < (y + H - d.y) / s / g.cell; r++) for (let c = Math.floor((x - d.x) / s / g.cell); c < (x + W - d.x) / s / g.cell; c++) n += g.ink[r * g.cols + c] ?? 0;
    if (!best || n < best.n) best = { ...b, n };
  }
  return best;
}

const linesOf = (it) => whole(mathText(String(it.text ?? "")).split(/\r?\n/)).filter((l, i, a) => l || (i && i < a.length - 1));
const SIZE = { graph: chartSize, track: trackSize, star: starSize, sketch: sketchSize }, DRAW = { graph: drawChart, track: drawTrack, star: drawStar, sketch: drawSketch };

// The paragraphs of a text, each a block of its own half a line apart. Empty lines between nearly all of its lines are how
// the planner breaks lines, not paragraphs: 13 lines set as 26 had no room, and a plate covered the question (macOS, 2026-12-26).
function paragraphs(it) {
  const lines = linesOf(it), full = lines.filter(Boolean), out = [[]];
  if (lines.length - full.length > full.length * 0.4) return [full];
  for (const l of lines) if (l) out.at(-1).push(l); else if (out.at(-1).length) out.push([]);
  return out.filter((p) => p.length);
}

/** The words set in a column of width w at size s: {rows: [{it, lines, y}], h, w}. */
function columnOf(texts, w, s, close = false) {
  let y = 0, on = 0;
  const rows = texts.map((t) => { const lines = (close ? tight(t.lines, s, w) : t.lines).flatMap((l) => { const q = setLine(l, s, w); on += q.broken; return q.lines; }).slice(0, 40), row = { ...t, lines, y }; y += lines.length * s * LINE + s * (close ? 0.25 : 0.5); return row; });
  // broken: the share of rows that go on from the one above: "t = 20/5 =" and "4 s" on two rows is hard to read, a sentence is not.
  const n = rows.reduce((v, r) => v + r.lines.length, 0);
  return { rows, broken: n ? on / n : 0, h: Math.max(0, y - s * 0.5), w: Math.max(0, ...rows.flatMap((r) => r.lines.map((l) => textWidth(l, s)))) };
}

// The figures under each other, or side by side in a wide room; null when one has not even its least size.
function figureRooms(figs, room, s, k) {
  const need = figs.map((f) => SIZE[f.it.type](f.it, s, k)), n = figs.length, side = room.w / n > room.h, gap = n > 1 ? s : 0;
  const each = { w: side ? (room.w - gap * (n - 1)) / n : room.w, h: side ? room.h : (room.h - gap * (n - 1)) / n };
  if (need.some((q) => q.minW > each.w || q.minH > each.h)) return null;
  const rooms = need.map((q, i) => ({ x: room.x + (side ? i * (each.w + gap) : 0), y: room.y + (side ? 0 : i * (each.h + gap)), w: Math.min(each.w, q.maxW), h: Math.min(each.h, q.maxH) }));
  // An upright path is read by its height: at 130 of 330 its places stood on each other under a wide working (macOS, 2026-12-27).
  const part = (q, i) => { const w = Math.min(1, rooms[i].w / q.w), h = Math.min(1, rooms[i].h / q.h); return ["up", "down"].includes(figs[i].it.dir) ? Math.sqrt(w) * h : Math.sqrt(w * h); };
  return { rooms, good: Math.min(...need.map(part)) };
}

/** The best division of one free area: {size, small, words, at, rooms, score}, or null when it does not hold everything. */
export function divide(area, texts, figs, { most, k, names = 22 * k }) {
  let best = null;
  const least = LEAST * k, keep = (c) => { if (!best || c.score > best.score + 1e-9) best = c; };
  // A long working with its lines joined two and two costs a little: twenty short rows of 14 took a plate over the question (macOS, 2026-12-27).
  // The least size too when no larger one fits: steps from 20.8 ended at 14.8, and a working that fits at 14 left its frame (Windows, 2026-12-27).
  const ways = texts.length ? [false, true] : [false], tries = [...ways.map((close) => [close, most]), ...ways.map((close) => [close, least, true])];
  for (const [close, from, last] of tries) for (let s = last && best ? 0 : from; s >= least - 1e-9; s -= k) {
    const cost = close ? 0.05 : 0, column = (t, w, z) => columnOf(t, w, z, close), letters = Math.min(1, s / most), small = Math.max(least, Math.min(s, names)), gap = s * 1.4;
    if (!figs.length) { const c = column(texts, area.w, s); if (c.h <= area.h) keep({ size: s, words: c, at: area, rooms: [], score: letters - 0.3 * c.broken - cost }); continue; }
    if (!texts.length) { const f = figureRooms(figs, area, small, k); if (f) keep({ size: s, small, rooms: f.rooms, score: lettersGood(letters) + figureGood(f.good) }); continue; }
    for (const p of PARTS) {
      const c = column(texts, area.w * p, s), right = { x: area.x + c.w + gap, y: area.y, w: area.w - c.w - gap, h: area.h };
      const f = c.h <= area.h && c.w <= area.w * p * 1.05 && figureRooms(figs, right, small, k);
      if (f) keep({ size: s, small, words: c, at: area, rooms: f.rooms, score: lettersGood(letters) + figureGood(f.good) - 0.6 * c.broken - cost });
    }
    const c = column(texts, area.w, s), under = { x: area.x, y: area.y + c.h + gap * 0.7, w: area.w, h: area.h - c.h - gap * 0.7 }, f = c.h < area.h && figureRooms(figs, under, small, k);
    if (f) keep({ size: s, small, words: c, at: area, rooms: f.rooms, score: lettersGood(letters) + figureGood(f.good) - 0.6 * c.broken - cost });
  }
  return best;
}

const isText = (it) => (it?.type ?? "text") === "text" && it?.text != null && !it.merged;
const long = (it) => linesOf(it).length > 1 || [...String(it.text)].length > 14;
// A whole calculation, "d = 20 × 0.5 + 40 = 50 m", is no answer for a blank: it stood under the question (macOS, 2026-12-27).
const sum = (it) => String(it.text).split("=").length > 2;
const same = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}.]/gu, "");
const STROKES = ["line", "arrow", "polyline", "point", "polygon", "arc", "angle", "axes"];

// "Δh = 15m" of a line "Δh = h₂ − h₁ = 40m − 25m = 15m", or "the distance is 50 m" of one that ends with "= 50 m".
const worked = (l, t) => { const said = /^.{1,8}?(?:为|為|是|：|:)\s*([-−]?\d+(?:\.\d+)?\s*[^\d\s。.]{0,6})[。.]?$/.exec(linesOf({ text: t }).join(" "))?.[1]; if (said && /=/.test(l)) return same(l.split("=").at(-1)).replace(/\.$/, "") === same(said); const [a, b, ...more] = linesOf({ text: t }).join(" ").split("=").map(same); return !!a && !!b && !more.length && l.split("=").length > 2 && same(l.split("=")[0]).endsWith(a) && same(l.split("=").at(-1)) === b; };
// Paragraphs without a heading of the figure that has nothing under it: "下落过程示意图：", "v-t 示意图如下：".
const HEADING = /^(?!\s*[(（]\s*\d).*(?:[图圖][像象]?)(?:如下|如[图圖]|如下所示|如[图圖]所示)?\s*[：:]\s*$/;
const headless = (ps, data) => (data ? ps.map((p, i) => ((p.length === 1 || i === ps.length - 1) && HEADING.test(p.at(-1)) ? p.slice(0, -1) : p)).filter((p) => p.length) : ps);
// Which texts are the working, set by the program, and which are left over from a figure drawn by hand beside its data.
function sort(items, { blanks, rules, toScreen, areas, k, words }) {
  const data = items.map((it, i) => ({ it, i })).filter((q) => isData(q.it)), known = new Set(data.flatMap(({ it }) => [...(it.lines ?? []).flatMap((l) => l.points.flat().map((v) => same(v))), ...(it.arrows ?? []).map((a) => same(mathText(a.label))), ...(it.stops ?? []).flatMap((s) => [same(String(s.label ?? "").split(/[(（]/)[0]), same(s.at), same(s.label), same(`${s.at}${it.unit}`), same(`${s.label}${s.at}`)]), same(it.xAxis?.text), same(it.yAxis?.text), same(it.xAxis?.name), same(it.yAxis?.name), "o", "0"]));
  const page = (words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join("\n"), part = (q) => /^\d$/.test(String(q ?? "")) && new RegExp(`[(（]\\s*${q}\\s*[)）]`).test(page); // the answer to a printed "(1)" says which
  const pairs = new Set(data.filter(({ it }) => it.type === "graph").map(({ it }) => same(`${it.yAxis?.name ?? ""}`.split(/[(（/]/)[0]) + same(`${it.xAxis?.name ?? ""}`.split(/[(（/]/)[0])).filter((v) => v.length > 1));
  const texts = [], drop = new Set(), edge = (b) => areas.some((a) => Math.abs(b.y - a.y - a.h) < 60 * k && b.x0 < a.x + a.w * 0.1 && b.x1 > a.x + a.w * 0.85), /* the foot of the answer area's own frame is no blank */ onRule = (at) => at && rules.some((b) => !edge(b) && at[0] > b.x0 - 60 * k && at[0] < b.x1 + 30 * k && Math.abs(at[1] - b.y) < 45 * k);
  items.forEach((it, i) => {
    if (!isText(it) || it.fixed || it.note || it.beside != null && items[it.beside]?.text && linesOf(it).length < 3 && !(data.length && it.free && !fin(it.x)) /* steps without places stood round the ring on the choice (macOS, 2026-12-27) */ || it.on === "axes") return;
    const at = fin(it.x) && fin(it.y) ? toScreen(it.x, it.y) : null, free = !at || areas.some((a) => inside(a, ...at, 8));
    // The result and the question's number in one text, "15 m\n4", beside working that has the result (macOS, 2026-12-27).
    if (data.length && !onRule(at) && linesOf(it).length === 2 && linesOf(it).every((l) => /^\s*[-−]?\d+(?:\.\d+)?\s*[a-z/²³°%℃]{0,5}\s*$/i.test(l)) && items.some((o) => o !== it && isText(o) && linesOf(o).length > 2 && linesOf(o).some((l) => /=/.test(l) && same(l.split("=").at(-1)) === same(linesOf(it)[0])))) return drop.add(i);
    if (linesOf(it).length > 1 || (long(it) && !(it.q != null && blanks && (onRule(at) || !sum(it))))) return texts.push(...headless(paragraphs(it), data.length).map((lines) => ({ it, i, lines })));
    if (!data.length) return;
    // An answer the working ends with, given again by itself: "50 m" stood on the question's full stop, then alone at the page's foot.
    if (!onRule(at) && /\d/.test(it.text) && items.some((o) => o !== it && isText(o) && linesOf(o).length > 2 && linesOf(o).some((l) => same(l).endsWith(same(mathText(it.text))) || worked(l, it.text)))) return drop.add(i);
    // The figure's own heading, and a number the working has: "运动过程示意图" and "3" stood in the column (macOS, 2026-12-27).
    // On a page without blanks the frame of the answer area is no rule to write on: "(1) 受力示意图：" stood above it.
    if (it.q == null && (!onRule(at) || !blanks) && (/(?:图|圖|图像|圖像|diagram|graph|figure)\s*[：:]?\s*$/i.test(it.text) || (/^\s*[-−]?\d+(?:\.\d+)?\s*$/.test(it.text) && items.some((o) => o !== it && isText(o) && linesOf(o).length > 2 && same(o.text).includes(same(it.text)))))) return drop.add(i);
    // An answer to a question without a blank that the working gives too: a "3" stood alone under "答：3小时后相遇" (macOS, 2026-12-27).
    if (it.q != null && !blanks && /^\s*[-−]?\d+(?:\.\d+)?\s*$/.test(it.text) && items.some((o) => o !== it && isText(o) && linesOf(o).length > 2 && new RegExp(`(?:=|：|:|是|为|為)\\s*${String(it.text).trim().replace(".", "\\.")}(?![\\d.]\\d|\\d)`).test(linesOf(o).join("\n")))) return drop.add(i);
    // "3小时" small under the printed question, over working that says "3小时后相遇" (macOS, 2026-12-27).
    if (it.q == null && !blanks && !free && !onRule(at) && /^\s*\d+(?:\.\d+)?\s*(?:[a-z/²³]{1,5}|[\u4e00-\u9fff]{1,3})\s*$/i.test(it.text) && items.some((o) => o !== it && isText(o) && linesOf(o).length > 2 && linesOf(o).some((l) => { const n = same(l).indexOf(same(it.text)); return n >= 0 && !/[\d.]/.test(same(l)[n - 1] ?? ""); }))) return drop.add(i);
    // Another value than the one the working ends with, "(2) x = 51 m" under "= 10 + 40 = 50 m", is a slip (macOS, 2026-12-27).
    const slip = it.q != null && !blanks && /^\s*(?:[^\d=]{1,6}=\s*)?(\d+(?:\.\d+)?)\s*([a-z/²³]{1,5})[。.]?\s*$/i.exec(mathText(it.text)), end = slip && items.filter((o) => o !== it && isText(o) && linesOf(o).length > 2).map((o) => /=\s*(\d+(?:\.\d+)?)\s*([a-z/²³]{1,5})[。.]?\s*$/i.exec(linesOf(o).at(-1))).findLast(Boolean);
    if (end && end[2] === slip[2] && Number(end[1]) !== Number(slip[1]) && !items.some((o) => o !== it && isText(o) && new RegExp(`(?<![\\d.])${slip[1].replace(".", "\\.")}(?![\\d.])`).test(mathText(o.text)))) return drop.add(i);
    // The figure's own numbers for "(1)" of a page without a blank: "-3" and "5" stood outside the answer area (macOS, 2026-12-27).
    if (it.q != null && !onRule(at) && known.has(same(it.text)) && rules.every(edge)) return drop.add(i);
    // "t=2s, h=20m" left over from a fall drawn by hand beside the same fall as data (macOS, 2026-12-27).
    const place = it.q == null && /^\s*t\s*=\s*\d+(?:\.\d+)?\s*s?\s*[,，;；]\s*[hsxy][₀-₉]*\s*=\s*(\d+(?:\.\d+)?)\s*m?\s*$/i.exec(mathText(it.text));
    if (place && data.some((d) => (d.it.stops ?? []).some((s) => s.at === Number(place[1])))) return drop.add(i);
    if (pairs.has(same(it.text)) && /[-–—−]/.test(it.text)) return drop.add(i); // the graph's name as an answer: "v-t" stood by "(1)" (macOS, 2026-12-27)
    if (it.q == null && /^\s*[I-Z]\s*$/.test(it.text)) return drop.add(i); // a point's letter without its point: "P" stood under the working (macOS, 2026-12-27)
    // "(1) 见右图" and "(2) 面积 = 4" by the printed question, small on its lines, belong to the working (macOS, 2026-12-27).
    if (it.q == null && !free && !onRule(at) && it.beside == null && /^\s*[(（]\s*\d\s*[)）]/.test(it.text)) { if (/[见見如][^，,。]{0,6}[图圖侧側]|[图圖][^，,。]{0,4}[见見如]/.test(it.text)) drop.add(i); else texts.push({ it, i, lines: linesOf(it) }); return; }
    if (it.q != null ? !blanks : free) { if (known.has(same(it.text))) drop.add(i); else texts.push({ it, i, lines: linesOf(it).map((l, n) => (n || !part(it.q) || /^\s*[(（]/.test(l) ? l : `(${it.q}) ${l}`)) }); }
  });
  return { data, texts, drop };
}

// The one or two strokes that run through the working, both in free space, as boxes to keep off; null when there are none or others.
function strokesThrough(items, toScreen, areas, k) {
  const strokes = items.filter((it) => [...STROKES, "rect", "underline"].includes(it?.type)), ends = strokes.map((it) => (it.points ?? [it.from, it.to]).filter((p) => Array.isArray(p) && p.every(fin)).map((p) => toScreen(...p)));
  if (!strokes.length || strokes.length > 2 || strokes.some((it, i) => !["line", "arrow", "polyline"].includes(it.type) || it.text || ends[i].length < 2 || !ends[i].every((p) => areas.some((a) => inside(a, ...p, 14 * k))))) return null;
  const boxes = ends.map((p) => { const b = bounds(p); return { x: b.x - 14 * k, y: b.y - 14 * k, w: b.w + 28 * k, h: b.h + 28 * k }; });
  const on = items.filter((it) => isText(it) && linesOf(it).length > 2 && fin(it.x) && fin(it.y)).map((it) => { const [x, y] = toScreen(it.x, it.y), z = (fin(it.size) ? it.size : 16) * k, l = linesOf(it); return { x, y, w: Math.max(...l.map((q) => textWidth(q, z))), h: l.length * z * LINE }; });
  return on.some((t) => boxes.some((b) => meets(t, b))) ? boxes : null;
}

/**
 * Places the working and the figures given as data. items: the board's items; sp: their space; rules: the page's
 * blanks. Returns null when there is nothing of its own to place, else {items (the placed ones marked merged), paths, texts,
 * box, plate}. Working alone is only set larger where it already stands in a free area.
 */
export function layOut(items, { look, sp, words = null, rules = [] }) {
  if (!look?.grid || !Array.isArray(items)) return null;
  const blanks = toWrite(rules, look);
  let areas = freeAreas(look);
  const k = look.dpi ?? 1, toScreen = (x, y) => [sp.ox + x * sp.nx * sp.s, sp.oy + y * sp.ny * sp.s], crossed = strokesThrough(items, toScreen, areas, k), { data, texts, drop } = sort(items, { blanks, rules, toScreen, areas, k, words });
  const most = printSize(words, look), hint = (a) => texts.filter(({ it }) => fin(it.x) && fin(it.y) && inside(a, ...toScreen(it.x, it.y), 12)).length / Math.max(1, texts.length);
  // A figure drawn by hand beside working of some length gets a room as well (sketch.js).
  const drawn = !data.length && texts.reduce((n, t) => n + t.lines.length, 0) >= 3 && sketchOf(items.map((it, i) => (texts.some((t) => t.i === i) ? { merged: true } : it)), { sp, bg: (x, y) => bgAt(look, x, y), toScreen, free: (x, y) => areas.some((a) => inside(a, x, y, 14 * k)) });
  if (drawn) { data.push({ it: drawn, i: Math.min(...drawn.own) }); for (const i of drawn.own) drop.add(i); }
  if (!data.length) {
    if (!texts.length || texts.reduce((n, t) => n + t.lines.length, 0) < 3 || (!crossed && items.some((it) => [...STROKES, "rect", "underline"].includes(it?.type))) || items.some((it) => (it?.type === "circle" && [...String(it.text ?? "")].length > 3))) return null;
    if (crossed) areas = freeAreas(taken(look, crossed)); else if (!areas.some((a) => hint(a) === 1)) return null;
  }
  let best = null;
  for (const a of areas) { const c = (data.length || crossed || hint(a) === 1) && divide(a, texts, data, { most, k, names: 22 * k * wide(look, k) }); if (c) { c.score += 0.08 * hint(a); c.area = a; if (!best || c.score > best.score) best = c; } }
  let plate = null;
  if (!best) {
    if (!data.length) return null;
    for (const [w, h] of [[640, 380], [820, 480], [1000, 620], [1e5, 1e5]]) {
      const b = leastPrint(look, w * k, h * k), a = b && { x: b.x + 14 * k, y: b.y + 12 * k, w: b.w - 28 * k, h: b.h - 24 * k };
      best = a && divide(a, texts, data, { most: Math.min(most, 18 * k), k });
      if (best) { best.area = a; plate = b; break; }
    }
    if (!best) return { error: "there is no room on the screen for this drawing: use fewer words and one figure" };
  }
  const paper = plate ? bgOf(look, plate) : bgAt(look, best.area.x + 4, best.area.y + 4), out = { paths: [], texts: [] };
  const done = new Set([...data.map((q) => q.i), ...texts.map((q) => q.i), ...drop]);
  for (const r of best.words?.rows ?? []) {
    const b = buildBoard([{ type: "text", x: 0, y: 0, text: "x", color: r.it.color }], { s: 1, ox: 0, oy: 0, nx: 1, ny: 1, dpi: k });
    out.texts.push({ x: Math.round(best.at.x * 10) / 10, y: Math.round((best.at.y + r.y) * 10) / 10, lines: data.length ? r.lines.map(noSide) : r.lines, color: b.texts[0].color, size: Math.round(best.size * 10) / 10, item: r.i, laid: true });
  }
  data.forEach(({ it, i }, n) => { const d = DRAW[it.type](it, best.rooms[n], { item: i, size: best.small, k, paper }); out.paths.push(...d.paths); out.texts.push(...d.texts); });
  const used = bounds([...out.paths.flatMap((p) => p.pts), ...out.texts.flatMap(textCorners)]), box = plate ?? { x: used.x - 6, y: used.y - 6, w: used.w + 12, h: used.h + 12 };
  if (plate) for (const q of [...out.paths, ...out.texts]) q.ground = paper;
  // Strokes and points of the same figure drawn by hand as well, in the area the figure took.
  const bare = data.length && !items.some((it) => it?.type === "axes");
  if (data.length) items.forEach((it, i) => {
    // One dot with no name, away from the figure: a ring round "B" came with one beside "A. 5 m" (macOS, 2026-12-27).
    if (bare && it?.type === "point" && !it.text && !it.label) return done.add(i);
    // "B" beside a ring round "B. 25 m" is the ring's own name: it stood on the option (macOS, 2026-12-27).
    if (bare && it?.type === "point" && items.some((o) => o?.type === "circle" && /^[A-H]$/i.test(same(it.text ?? it.label)) && new RegExp(`^\\s*${same(it.text ?? it.label)}\\s*(?:[.．、:：)）]|$)`, "i").test(String(o.text ?? "")))) return done.add(i);
    // The head of an axis drawn by hand, as an arrow of its own a few points long (macOS, 2026-12-27).
    if (bare && ["arrow", "line"].includes(it?.type) && !it.text && !it.label && !it.snapped && Array.isArray(it.from) && Array.isArray(it.to) && Math.hypot(...toScreen(...it.from).map((v, n) => v - toScreen(...it.to)[n])) < 30 * k) return done.add(i);
    // An arrow with no words down through the lines of the question is left over from a figure drawn by hand (macOS, 2026-12-27).
    if (bare && ["arrow", "line"].includes(it?.type) && !it.text && !it.label && !it.snapped && crossesPrint(it, toScreen, words)) return done.add(i);
    // A line named "7. (1)" over the free area underlines nothing: it ran through the graph (macOS, 2026-12-27).
    if (["underline", "line"].includes(it?.type) && !it.snapped && /^\s*(?:\d{1,2}\s*[.．、]?)?\s*(?:[(（]\s*\d{1,2}\s*[)）])?\s*$/.test(String(it.text ?? "x")) && Array.isArray(it.from)) return done.add(i);
    // An arrow whose words went to the working says nothing any more: it stood across the question (macOS, 2026-12-27).
    if (bare && ["arrow", "line"].includes(it?.type) && !it.snapped && texts.some((t) => t.it.beside === i)) return done.add(i);
    // The graph's own name on an arrow: the name was dropped and its arrow stood across the working (macOS, 2026-12-27).
    if (bare && ["arrow", "line"].includes(it?.type) && !it.snapped && ([...drop].some((n) => items[n]?.beside === i) || /(?:图|圖|图像|圖像|diagram|graph)\s*$/i.test(String(it.text ?? it.label ?? "")))) return done.add(i);
    // A frame drawn round the answer area ran through the graph that was set in it (macOS, 2026-12-27).
    if (bare && ["polyline", "rect", "line", "arrow"].includes(it?.type) && !it.text && !it.label && !it.snapped && through(it, toScreen, used)) return done.add(i);
    if (!STROKES.includes(it?.type) || it.text || it.on === "axes") return;
    const p = [it.from, it.to, ...(it.points ?? []), fin(it.x) && fin(it.y) ? [it.x, it.y] : null].filter((q) => Array.isArray(q) && q.every(fin)).map((q) => toScreen(...q));
    if (p.length && p.every((q) => inside(best.area, ...q, 30 * k))) done.add(i);
  });
  return { items: items.map((it, i) => (done.has(i) ? { merged: true } : it)), ...out, box, plate: plate && { x: plate.x, y: plate.y, w: plate.w, h: plate.h, color: paper }, size: best.size, area: best.area };
}

// "如右图所示" of a figure that is set under the words says no side (macOS, 2026-12-27).
const noSide = (l) => l.replace(/([见見如])\s*[左右上下](?:侧|側|方|边|邊|面)?\s*([图圖])/g, "$1$2").replace(/[图圖]\s*[见見在如]\s*[左右上下](?:侧|側|方|边|邊|面)/g, "见图").replace(/([见見])\s*[左右](?:侧|側|方|边|邊)/g, "$1图").replace(/([见見如])\s*[左右](?:侧|側|方|边|邊|面)?\s*(?=所[示见見])/g, "$1图").replace(/([见見如])[图圖](?=[\u4e00-\u9fff]{1,5}[图圖](?:所[示见見]|$|[。；，,.]))/g, "$1");

// Does a stroke run through two or more printed lines?
function crossesPrint(it, toScreen, words) {
  const [a, b] = [it.from, it.to].map((p) => (Array.isArray(p) && p.every(fin) ? toScreen(...p) : null));
  return !!a && !!b && (words ?? []).filter((l) => (l.tokens ?? []).some(([, x, y, w, h]) => Array.from({ length: 41 }, (_, n) => n / 40).some((f) => inside({ x, y, w, h }, a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)))).length >= 2;
}

// Does an item's outline run through a box? A frame wholly round it counts by its edges as well.
function through(it, toScreen, b) {
  const p = (it.type === "rect" ? [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h], [it.x, it.y]] : it.points ?? [it.from, it.to]).filter((q) => Array.isArray(q) && q.every(fin)).map((q) => toScreen(...q)), c = p.length > 2 && bounds(p);
  return p.slice(1).some((q, i) => Array.from({ length: 21 }, (_, n) => n / 20).some((f) => inside(b, p[i][0] + (q[0] - p[i][0]) * f, p[i][1] + (q[1] - p[i][1]) * f))) || (c && inside(c, b.x + b.w / 2, b.y + b.h / 2));
}

// The page's colour under a box: the commonest of a few spots.
function bgOf(look, b) {
  const n = new Map();
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { const c = bgAt(look, b.x + (b.w * (i + 0.5)) / 8, b.y + (b.h * (j + 0.5)) / 8); n.set(c, (n.get(c) ?? 0) + 1); }
  return [...n].sort((p, q) => q[1] - p[1])[0][0];
}
