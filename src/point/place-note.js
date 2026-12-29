// Words that go with a mark, in free space and whole (docs/screen-board.md). The service never broke a planner's long
// line: three lines of 52 characters on a chat window had no empty area wide enough, so they were drawn across the
// messages and the run still said done (macOS, 2026-12-25). Here a text that has no place of its own, that still
// covers print, or that runs out of its area is broken into lines and set in the free area nearest what it belongs
// to: free of print, of the other marks and of OpenSkydive's own windows. No area holds it: it is named (stuck).
import { bgAt, inkShare, isNote, limitOf, printShare } from "./check.js";
import { bounds, textCorners, textWidth } from "./board.js";
import { emptyAreas } from "./look.js";

const r1 = (v) => Math.round(v * 10) / 10;
const LINE = 1.3, WIDEST = 34; // letters in a line at most: a longer one is hard to read back
const CLOSERS = /^[，。、；：！？）】》”’,.;:!?)\]}%²³¹⁰-⁹₀-₉]/, OPENER = /[(（「“‘[{]$/;

// Sentences a planner broke into lines itself, whole again: broken a second time, every other line was a word or two.
// A line that ends a clause, and one that starts a list item, stay lines of their own.
const whole = (lines) => lines.reduce((out, l) => {
  const line = String(l).trim(), last = out.at(-1);
  if (!last || !line || /[。！？；：.!?;:]["”’）)]?$/.test(last) || /^(?:[-•·*]|[(（]?\d+[.、)）])/.test(line)) return [...out, line];
  return [...out.slice(0, -1), last + (/[\w,]$/.test(last) && /^\w/.test(line) ? " " : "") + line];
}, []);

// What stays on one row: a number with its unit ("15 m", "20°C", "3 小时"), a value with its letter ("v=10 m/s"), a Latin word.
const PIECES = /(?:[A-Za-zΔ][\w₀-₉]*)?(?:[=≈]\s*)?[-−]?\d[\d.]*\s*(?:°C|[°℃%Ω]|(?:[kcmμ]?m(?:\/(?:s|h|min))?|[km]?g|m?s|h|min|[kM]?[NJWVA]|Hz|k?Pa|m?L)(?![A-Za-z])|小时|小時|分钟|分鐘|千米|米|秒)[²³]?\s*|(?:[=≈]\s*)?[A-Za-z0-9_'’.\-/+%]+\s*|\s+|[^]/gu;

/** Lines no wider than `room` at `size`: Latin words stay whole, a closing mark never starts a line. */
export function wrapLines(lines, size, room) {
  const out = [];
  if (lines.length > 1 && lines.some((l) => textWidth(String(l), size) > room)) lines = whole(lines);
  for (const line of lines) {
    let cur = "";
    for (const w of String(line).match(PIECES) ?? [""]) {
      if (cur && textWidth(cur + w.trimEnd(), size) > room && !CLOSERS.test(w)) { const open = cur.trim().length > 1 && OPENER.exec(cur.trimEnd())?.[0]; out.push(open ? cur.trimEnd().slice(0, -1).trimEnd() : cur.trimEnd()); cur = (open || "") + w.trimStart(); } else cur += w; // an opening bracket goes with what it holds
      while (textWidth(cur.trimEnd(), size) > room * 1.25 && [...cur].length > 1) { // one word wider than the room
        let n = 1;
        const all = [...cur];
        while (n < all.length && textWidth(all.slice(0, n + 1).join(""), size) <= room) n++;
        out.push(all.slice(0, n).join("")); cur = all.slice(n).join("");
      }
    }
    out.push(cur.trimEnd());
  }
  return out;
}

// Contrast of two #RRGGBB colours, 1 to 21 (WCAG).
export function contrast(a, b) {
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const p = lum(a), q = lum(b);
  return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
}

// Does a box lie across two backgrounds (a side bar and the page beside it)?
const across = (look, b) => { const v = [0.02, 0.35, 0.65, 0.98].map((n) => parseInt(bgAt(look, b.x + b.w * n, b.y + b.h / 2).slice(1, 3), 16)); return Math.max(...v) - Math.min(...v) > 5; };
const gap = (a, b) => Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));

// The look's grid with everything drawn or shown on top of it marked as taken.
function takenGrid(look, blocks) {
  const g = look.grid, ink = Uint8Array.from(g.ink), s = look.display.width / look.image.width;
  for (const b of blocks) {
    const c0 = Math.floor((b.x - look.display.x) / s / g.cell), c1 = Math.ceil((b.x + b.w - look.display.x) / s / g.cell);
    const r0 = Math.floor((b.y - look.display.y) / s / g.cell), r1b = Math.ceil((b.y + b.h - look.display.y) / s / g.cell);
    for (let r = Math.max(0, r0); r < Math.min(g.rows, r1b); r++) for (let c = Math.max(0, c0); c < Math.min(g.cols, c1); c++) ink[r * g.cols + c] = 1;
  }
  return { cols: g.cols, rows: g.rows, cell: g.cell, ink };
}

// Where a stroke runs: a closed box takes its edge, not its inside, but words inside a box would read as its content.
const strokeBox = (p) => { const b = bounds(p.pts), k = p.width + 4; return { x: b.x - k, y: b.y - k, w: b.w + 2 * k, h: b.h + 2 * k }; };

const around = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const mid = (r) => r.y + r.h / 2;
// Do two boxes share a good part of their height, so that one reads as on the line of the other?
const level = (a, b) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.3 * Math.min(a.h, b.h);
const meetsX = (r, by) => r.x < by.x + by.w && r.x + r.w > by.x;
// The printed lines a mark is on (an underline lies below its own, a note's own place just past the end of it) and their span with it.
function lineOf(by, rows) {
  const own = rows.filter((r) => meetsX(r, { x: by.x - r.h, w: by.w + 2 * r.h }) && mid(r) < by.y + by.h && by.y - mid(r) < r.h * 1.3), on = [by, ...own];
  return { own, y0: Math.min(...on.map((r) => r.y)), y1: Math.max(...on.map((r) => r.y + r.h)) };
}

// The printed line an arrow's tip is at. The arrow stands beside its line, so words by the arrow alone were set level with
// the next line, as if about that one (macOS, 2026-12-26).
// The words of an arrow that points at a picture start past its tail, away from what it points at: placed by the whole
// arrow they began at its head and covered the red balloon it pointed to (Windows, 2026-12-28). {x, y, w, h} or null.
function pastTail(item, paths, items, t, k) {
  const shaft = items[item]?.type === "arrow" ? paths.find((p) => p.item === item && !p.closed && !p.fill)?.pts : null;
  if (!shaft || shaft.length < 2) return null;
  const [a, b] = [shaft[0], shaft.at(-1)], d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, [dx, dy] = [(a[0] - b[0]) / d, (a[1] - b[1]) / d];
  const w = Math.max(...t.lines.map((l) => textWidth(l, t.size))), h = t.lines.length * t.size * LINE, g = 8 * k, cx = a[0] + dx * (g + w / 2), cy = a[1] + dy * (g + h / 2);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function pointedAt(item, paths, items, rows, k) {
  const tip = items[item]?.type === "arrow" ? paths.find((p) => p.item === item)?.pts.at(-1) : null;
  if (!tip) return null;
  const off = (r) => gap(r, { x: tip[0], y: tip[1], w: 0, h: 0 });
  const row = rows.reduce((a, r) => (off(r) <= 14 * k && (!a || off(r) < off(a)) ? r : a), null);
  return row && { own: [row], y0: row.y, y1: row.y + row.h };
}

/**
 * How far a note at `box` reads from its mark `by`. rows: the page's printed lines. The nearest free place was right of the
 * title, with a line between it and the marked sentence, and read as a word on the title (macOS, 2026-12-26). So a printed
 * line in between, or the end of another line, counts as a way off, and the marked line's own ends as near, its right one first.
 */
function apart(box, by, rows, { own, y0, y1 }, k) {
  if (own.length && Math.min(box.y + box.h, y1) - Math.max(box.y, y0) > 0.4 * Math.min(box.h, y1 - y0)) return gap(box, by) / 2 + (box.x < by.x ? 60 * k : 0);
  const others = rows.filter((r) => !own.includes(r));
  const between = others.some((r) => meetsX(r, by) && (box.y + box.h / 2 >= y1 ? mid(r) > y1 && mid(r) < box.y : mid(r) < y0 && mid(r) > box.y + box.h));
  const other = others.some((r) => level(r, box) && gap(box, r) < 80 * k);
  return gap(box, by) + (between ? 350 * k : other ? 150 * k : 0);
}

// Is a note level with another printed line, and not with its own?
const astray = (b, rows, { own, y0, y1 }) => own.length > 0 && !(b.y < y1 && b.y + b.h > y0) && rows.some((r) => !own.includes(r) && level(r, b));

const FAR = 120; // points from its mark at which words no longer read as belonging to it
// How far a box is from a mark and the printed line it is on: the end of a long marked line is beside the mark.
const fromLine = (b, by, own) => Math.min(...[by, ...own].map((r) => gap(b, r)));

// A page with no free place, or none near: the words go on a plate (legible.js) right by their mark, over as little print
// as can be, never over the marked words or another mark. print: printed words' boxes that it must keep off, if any.
// Under another window that lies over the page: not seen where it is (macOS, 2026-12-28).
const underWindow = (look, b) => (look.over ?? []).some(([x0, y0, x1, y1]) => gap(b, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }) === 0);

function onPlate(look, t, by, others, area, k, { print = [], alone = false } = {}) {
  const size = r1(Math.max(t.size, 16 * k)), m = 20 * k, lines = wrapLines(t.lines, size, Math.min(WIDEST * size, (area.x1 - area.x0) * 0.6));
  const w = Math.max(...lines.map((l) => textWidth(l, size))), h = lines.length * size * LINE;
  const spots = [...(alone ? [[by.x, by.y]] : []), [by.x, by.y + by.h + m], [by.x, by.y - h - m], [by.x + by.w + m, by.y], [by.x - w - m, by.y],
    // Further round the mark, nearest first, when a window lies over the near spots (macOS, 2026-12-28).
    ...[2, 4, 7].flatMap((f) => [[by.x - w - m * f, by.y], [by.x, by.y + by.h + m * f], [by.x - w - m * f, by.y + by.h + m * f], [by.x, by.y - h - m * f], [by.x - w - m * f, by.y - h - m * f], [by.x + by.w + m * f, by.y + by.h + m * f]])].map(([x, y]) => ({ x: Math.min(Math.max(x, area.x0 + m), area.x1 - w - m), y, w, h }));
  const meets = (a, b) => gap({ x: a.x - m / 3, y: a.y - m / 3, w: a.w + m * 0.66, h: a.h + m * 0.66 }, b) === 0;
  const ok = spots.filter((p) => p.y >= area.y0 + m && p.y + h <= area.y1 - m && p.x >= area.x0 && ![...(alone ? [] : [by]), ...others].some((o) => meets(p, o)) && !print.some((o) => gap({ x: p.x - 9 * k, y: p.y - 6 * k, w: p.w + 18 * k, h: p.h + 12 * k }, o) === 0));
  // The least ink first, and of spots alike the nearest to the mark.
  const far = (p) => Math.hypot(p.x + p.w / 2 - (by.x + by.w / 2), p.y + p.h / 2 - (by.y + by.h / 2));
  const best = ok.sort((a, b) => Math.round(inkShare(look, a) * 20) - Math.round(inkShare(look, b) * 20) || far(a) - far(b))[0];
  return best ? { ...best, size, lines } : null;
}

const LOST = 1.6; // contrast under which a colour is as good as gone: orange on light grey (1.9) went off the window for it (macOS, 2026-12-26)

// A short note past an end of its line but half a line off it, between that line and the next one, comes level with its own
// (Windows, 2026-12-26). False when something stands there (the command bar): it needs another place.
function align(look, t, b, { own, y0, y1 }, others) {
  const y = (y0 + y1 - b.h) / 2, off = Math.abs(b.y - y), to = { ...b, y };
  if (!t.note || t.lines.length > 1 || !own.length || own.some((r) => meetsX(r, b)) || off < 0.25 * b.h || off > b.h) return true;
  if (printShare(look, to, t) > 0.1 || others.some((o) => gap(to, o) === 0)) return false;
  b.y = y; t.y = r1(y);
  return true;
}

// A note that touches the print beside it (a line's full stop), or all but does, moves the few points off it, along its line.
function slide(look, t, b, others, area, k) {
  const share = (o) => Math.max(...[-5, 0, 5].map((d) => printShare(look, { ...o, x: o.x + d * k }, t)));
  if (!t.note || share(b) < 0.02) return false;
  for (let d = 4; d <= 24; d += 4) for (const dx of [d * k, -d * k]) {
    const to = { ...b, x: b.x + dx };
    if (share(to) > 0 || others.some((o) => gap(to, o) === 0) || (area && (to.x < area.x0 || to.x + to.w > area.x1))) continue;
    t.x = r1(t.x + dx); b.x += dx;
    return true;
  }
  return false;
}

/**
 * Places the texts that need it. items: the built items (free: no place of its own; beside: the item it explains);
 * over: item numbers that ran out of their area (fitToAreas). area: the window {x0, y0, x1, y1}, kept to when it has
 * room. print: the printed lines, {x, y, w, h}, null when they were not read. Returns {placed, stuck}: item numbers.
 */
export function layNotes(look, texts, boxes, paths, items, { over = [], area = null, print = null } = {}) {
  const out = { placed: [], stuck: [] };
  if (!look?.grid) return out;
  const k = look.dpi ?? 1, s = look.display.width / look.image.width, pad = 6 * k;
  const marks = [...new Set(paths.map((p) => p.item))];
  for (const t of texts) {
    if (t.seated || t.label) continue;
    const b = boxes.find((x) => x.item === t.item), it = items[t.item] ?? {};
    if (!b) continue;
    const apartFrom = t.asked && it.beside == null && gap(b, t.asked) > FAR * k;
    const only = marks.length === 1 && it.note ? marks[0] : null, mark = boxes.find((x) => x.item === it.beside) ?? boxes.find((x) => x.item === only) ?? (it.about ? b : t.asked ?? b);
    const rows = print ?? [], aimed = pointedAt(mark.item, paths, items, rows, k), tail = aimed ? null : pastTail(mark.item, paths, items, t, k), line = tail ? { own: [], y0: tail.y, y1: tail.y + tail.h } : aimed ?? lineOf(mark, rows), by = tail ?? (aimed ? around(mark, aimed.own[0]) : mark), must = it.free || apartFrom || over.includes(t.item + 1) || printShare(look, b, t) > limitOf(t) || underWindow(look, b);
    const others = [...paths.filter((p) => p.item !== t.item).map(strokeBox), ...texts.filter((o) => o !== t && !(items[o.item]?.free && !out.placed.includes(o.item + 1))).map((o) => bounds(textCorners(o))),
      // Our own windows, and other windows that lie over the page: a note seated under a system alert was not seen, and
      // the run said it was written (macOS, 2026-12-28).
      ...(t.off ? [t.off] : []), ...[...(look.own ?? []), ...(look.over ?? [])].map((r) => ({ x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] }))];
    // Written on free paper, but far past the end of the one marked line (macOS, 2026-12-26), or level with another line and
    // read as a word on that one (Windows, 2026-12-26): nearer if there is room.
    const held = !must && only != null && mark !== b, stray = held && (astray(b, rows, line) || !align(look, t, b, line, others)), loose = stray || (held && fromLine(b, by, line.own) > FAR * k);
    if (!must && !loose) { slide(look, t, b, others, area, k); continue; }
    const grid = takenGrid(look, others);
    // Near its mark, in the window, not as a column of single words, and not where its colour is lost (white working
    // stays beside the page, never on it).
    const weigh = (box, lines, inside) => apart(box, by, rows, line, k) + (contrast(t.color, bgAt(look, box.x + box.w / 2, box.y + box.h / 2)) < LOST ? 2000 * k : 0) + (across(look, box) ? 200 * k : 0) + (inside ? 0 : 400 * k) + Math.max(0, lines.length - 6) * t.size;
    let best = null;
    // A short note first at the ends of the marked line: the free areas are cut without regard to it, and none began there.
    if (it.note && t.lines.length === 1 && line.own.length) {
      const all = [mark, ...line.own], x0 = Math.min(...all.map((o) => o.x)), x1 = Math.max(...all.map((o) => o.x + o.w));
      // Letters too tall for the line's own height are set at the size of a sentence: at 25.7 the note stood 400 points off (macOS, 2026-12-26).
      for (const size of new Set([Math.max(t.size, 16 * k), 16 * k])) for (const d of [10, 14, 18]) for (const right of [true, false]) {
        if (best && best.size > size) break;
        const w = textWidth(t.lines[0], size), h = size * LINE, y = (line.y0 + line.y1 - h) / 2, x = right ? x1 + d * k : x0 - w - d * k;
        const box = { x, y, w, h }, cost = weigh(box, t.lines, true);
        if (area && (x < area.x0 + pad || x + w > area.x1 - pad || y < area.y0 || y + h > area.y1)) continue;
        if (printShare(look, box, { ...t, size }) > 0 || others.some((o) => gap(box, o) === 0) || (best && best.cost <= cost)) continue;
        best = { cost, ...box, size, lines: t.lines };
      }
    }
    for (const want of [Math.max(t.size, 16 * k), t.size, t.size * 0.9, t.size * 0.8]) {
      const size = r1(Math.max(want, Math.min(t.size, 14 * k))), need = { w: (4 * size) / s, h: (1.5 * size + 2 * pad) / s };
      for (const a0 of emptyAreas(grid, { max: 24, minW: need.w, minH: need.h })) {
        const a = { x: look.display.x + a0.x * s, y: look.display.y + a0.y * s, w: a0.w * s, h: a0.h * s };
        const inside = !area || (a.x + a.w > area.x0 && a.x < area.x1 && a.y + a.h > area.y0 && a.y < area.y1);
        if (inside && area) { const x1 = Math.min(a.x + a.w, area.x1), y1 = Math.min(a.y + a.h, area.y1); a.x = Math.max(a.x, area.x0); a.y = Math.max(a.y, area.y0); a.w = x1 - a.x; a.h = y1 - a.y; }
        const room = Math.min(a.w - 2 * pad, WIDEST * size);
        if (room < 4 * size) continue;
        const lines = wrapLines(t.lines, size, room), w = Math.max(...lines.map((l) => textWidth(l, size))), h = lines.length * size * LINE;
        if (h > a.h - 2 * pad || lines.length > 16 || w > a.w - pad) continue;
        const x = Math.min(Math.max(by.x, a.x + pad), a.x + a.w - w - pad), y = Math.min(Math.max(line.y0, a.y + pad), a.y + a.h - h - pad), box = { x, y, w, h };
        const cost = weigh(box, lines, inside);
        if (!best || cost < best.cost) best = { cost, x, y, w, h, size, lines };
      }
      if (best) break;
    }
    // Only to the marked line itself: nearer but beside other lines, it would read as about those.
    if (loose && !(best && best.y < line.y1 && best.y + best.h > line.y0 && fromLine(best, by, line.own) < (stray ? FAR * k : fromLine(b, by, line.own) / 2))) continue;
    // Free, but far from its mark, while nothing is printed round the mark (a picture, a pattern): a plate there says more.
    if (best && !loose && print && area && (it.beside != null || it.free || it.note) && gap(best, by) > FAR * k) {
      const close = onPlate(look, t, by, others, area, k, { print, alone: mark === b || mark === t.asked });
      if (close) { best = close; t.plate = true; }
    }
    // However short: "这里要注意" with no free place stood bare on the page's words (Windows, 2026-12-26). It goes by the words
    // it is about (t.about), not by the place at their end, which the command bar may cover.
    if (!best && (it.beside != null || t.about || only != null || isNote(t)) && area) { best = onPlate(look, t, t.about ?? by, others, area, k); t.plate = !!best; }
    if (!best) { out.stuck.push(t.item + 1); continue; }
    Object.assign(t, { x: r1(best.x), y: r1(best.y), size: best.size, lines: best.lines });
    Object.assign(b, { x: best.x, y: best.y, w: best.w, h: best.h });
    out.placed.push(t.item + 1);
  }
  return out;
}

/** A note that found room only far from the words it is about gets a line under them, in its colour. at: an item's box on the screen. */
export function tieNotes(texts, items, at, k = 1) {
  return texts.flatMap((t) => {
    const b = items[t.item]?.about && at(items[t.item].about);
    if (!b || t.plate || gap(bounds(textCorners(t)), b) <= FAR * k) return [];
    const y = b.y + b.h + 2 * k;
    return [{ pts: [[b.x, y], [b.x + b.w, y]].map((p) => p.map(r1)), color: t.color, width: 2.6 * k, item: t.item }];
  });
}
