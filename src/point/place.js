// Placement fixes the service makes before a board is drawn (docs/screen-board.md), so a planner's few-point
// estimate on a page picture never costs another model turn: an underline drops into the gap under its line of
// print, and a text block that still covers print after the small nudge (check.js nudgeTexts) moves whole into
// the nearest empty area that holds it. Overlaps between the planner's own items are only reported.
import { LIMIT, bgAt, inkShare, isNote, printShare } from "./check.js";
import { textCorners, textWidth } from "./board.js";
import { questionBlanks, withoutPrintedStrokes } from "./place-question.js";

const r1 = (v) => Math.round(v * 10) / 10;

/**
 * The blanks of a page: underlines with nothing printed right above or below them (a thin line runs through one
 * grid row, or two when it lies on a cell edge), at least three cells long. Screen coordinates: {x0, x1, y}.
 */
export function blanksOf(look) {
  const g = look?.grid;
  if (!g?.inkH) return [];
  const s = look.display.width / look.image.width;
  // What lies under the window is no print below its last line: a blank just above the window's bottom stays a blank
  // (question 13 of a long page, Windows 2026-12-24, got its answer written under the window).
  const w = look.window, end = w?.height > 0 ? Math.ceil((w.y + w.height - look.display.y) / s / g.cell) : g.rows;
  const at = (r, c) => (r < 0 || r >= g.rows || r >= end ? 0 : g.ink[r * g.cols + c]);
  const rule = (r, c) => at(r, c) && g.inkH[r * g.cols + c] <= 3; // a rule, not letters
  const out = [];
  for (let r = 0; r < g.rows; r++) {
    let c = 0;
    while (c < g.cols) {
      // Print in the cell below counts only when it starts close under the line: the tops of the next line's letters
      // 7 picture pixels and more below it (tight line spacing) leave the blank whole (Mac English page, 2026-12-25:
      // at 7.5 px, "the most important" found 64 of its 150 pixels and ran over "(important)").
      const far = (k) => g.inkY[(r + 1) * g.cols + k] - g.inkH[(r + 1) * g.cols + k] - g.inkY[r * g.cols + k] >= 7;
      const thin = (k) => rule(r, k) && !at(r - 1, k) && (!at(r + 1, k) || far(k) || (rule(r + 1, k) && !at(r + 2, k)));
      if (!thin(c)) { c++; continue; }
      let e = c;
      // A cell goes on with the rule only at the rule's height: the small "°" after a blank is thin too, and the answer
      // was centred over both (Mac m25, 2026-12-25).
      const y0 = g.inkY[r * g.cols + c];
      while (e < g.cols && thin(e) && Math.abs(g.inkY[r * g.cols + e] - y0) <= 2) e++;
      // A short stroke with letters right up against both ends is a character (一, a minus) on a low-resolution
      // screen, not a blank: real blanks here run six cells and more, with a space before them.
      const tall = (k) => k >= 0 && k < g.cols && [r - 1, r, r + 1].some((y) => at(y, k) && g.inkH[y * g.cols + k] > 3);
      const stroke = e - c < 4 && tall(c - 1) && tall(e);
      if (e - c >= 2 && !stroke) {
        let ys = 0;
        for (let k = c; k < e; k++) ys += g.inkY[r * g.cols + k];
        // Its ends where the rule's ink ends in the end cells (look.js inkL/inkR), not at the cells' edges.
        const l0 = g.inkL ? g.inkL[r * g.cols + c] : 0, r1 = g.inkR ? g.inkR[r * g.cols + e - 1] + 1 : g.cell;
        const piece = { x0: look.display.x + (c * g.cell + l0) * s, x1: look.display.x + ((e - 1) * g.cell + r1) * s, y: look.display.y + (ys / (e - c)) * s, r, c, e };
        // One blank drawn faint at low resolution breaks into pieces a cell or two apart: they are one blank.
        const last = out.at(-1);
        if (last && last.r === r && c - last.e <= 2) { last.y = (last.y * (last.e - last.c) + piece.y * (e - c)) / (last.e - last.c + e - c); last.x1 = piece.x1; last.e = e; }
        else out.push(piece);
      }
      c = e;
    }
  }
  // Only the front window's blanks: a rule in another app's window beside it took question 1's answer (Mac m23,
  // 2026-12-25: a Chrome page behind Safari).
  const inWin = (b) => !(w?.width > 0) || ((b.x0 + b.x1) / 2 >= w.x && (b.x0 + b.x1) / 2 <= w.x + w.width && b.y >= w.y);
  // The lower edge of a button on the command bar is a thin line too: question 1's answer went to it (Windows, 2026-12-26).
  const onBar = (b) => (look.own ?? []).some(([x0, y0, x1, y1]) => (b.x0 + b.x1) / 2 > x0 && (b.x0 + b.x1) / 2 < x1 && b.y > y0 && b.y < y1);
  // A rule lying on a cell edge can read in one row for part of its length and in the next row for the rest: the two
  // pieces end to end at nearly one height are one blank (Mac m23, 2026-12-25: "-4" took the right half of question
  // 4's first blank).
  for (let i = out.length - 1; i >= 0; i--) {
    const p = out[i], q = out.find((o) => o !== p && Math.abs(o.r - p.r) === 1 && Math.abs(o.y - p.y) <= 6 * s && (o.e >= p.c - 1 && o.e <= p.c + 1 || p.e >= o.c - 1 && p.e <= o.c + 1));
    if (!q) continue;
    const n = q.e - q.c + p.e - p.c;
    q.y = (q.y * (q.e - q.c) + p.y * (p.e - p.c)) / n; q.x0 = Math.min(q.x0, p.x0); q.x1 = Math.max(q.x1, p.x1); q.c = Math.min(q.c, p.c); q.e = Math.max(q.e, p.e);
    out.splice(i, 1);
  }
  return out.filter((b) => b.e - b.c >= 3).map(({ r, c, e, ...b }) => b).filter((b) => inWin(b) && !onBar(b));
}

/**
 * Seats each one-line answer on the blank it was meant for: the nearest blank whose line lies from just above the
 * block to a little below it and starts left of the block's end, within about 60 points to its right, or a blank
 * anywhere to its left on the same printed line (an answer written in the margin). The answer
 * then stands centred on the line instead of being struck through by it or covering the print before it.
 */
export function seatOnBlanks(look, texts, boxes, items = [], lines = null) {
  const blanks = withoutPrintedStrokes(blanksOf(look), lines, look), k = look?.dpi ?? 1, out = [], used = new Set();
  if (!blanks.length) return out;
  const asked = questionBlanks(items, lines, blanks, look), owned = new Set(asked.values());
  const dark = (x, y) => parseInt(bgAt(look, x, y).slice(1, 3), 16) < 110, up = ((look.grid.cell * look.display.width) / look.image.width) * 1.2;
  const paper = blanks.map((l) => dark((l.x0 + l.x1) / 2, l.y - up));
  // A figure's own labels (a point's letter, an angle's degrees, anything on or next to a drawn shape) are not answers.
  const pad = 24 * k, figure = boxes.filter((x) => !["text", "circle", "underline"].includes(x.kind));
  const onFigure = (b) => figure.some((f) => b.x < f.x + f.w + pad && b.x + b.w > f.x - pad && b.y < f.y + f.h + pad && b.y + b.h > f.y - pad);
  // A numbered list of answers beside the page ("1. started", "2. watered", ...) goes onto the blanks in reading order.
  const order = [...blanks.keys()].sort((p, q) => (Math.abs(blanks[p].y - blanks[q].y) > 8 * k ? blanks[p].y - blanks[q].y : blanks[p].x0 - blanks[q].x0));
  const right = Math.max(...blanks.map((l) => l.x1)) - 4 * k, listed = new Map();
  const numbered = boxes.filter((x) => x.kind === "text" && x.x >= right).map((x) => [x, /^\s*(\d+)[.、)）]\s*\S/.exec(texts.find((t) => t.item === x.item)?.lines?.[0] ?? "")]).filter(([, m]) => m);
  if (numbered.length >= 2 && new Set(numbered.map(([, m]) => m[1])).size === numbered.length && numbered.every(([, m]) => +m[1] >= 1 && +m[1] <= order.length)) {
    for (const [x, m] of numbered) listed.set(x.item, order[+m[1] - 1]);
  }
  for (const b of boxes.filter((x) => x.kind === "text")) {
    const t = texts.find((x) => x.item === b.item);
    if (!t || t.lines.length !== 1 || /^\s*[A-Za-z]'?\s*$/.test(t.lines[0]) || onFigure(b)) continue;
    // Answers go on the paper their blank is on; a line written on a dark empty area beside a light page is working, not an
    // answer. A dark page is paper too: its answers stood under the lines (macOS, 2026-12-26).
    const ground = dark(t.x + 2 * k, t.y + t.size * 0.6);
    // The question's own blank wins wherever the planner wrote (questionBlanks ties it by number, not by place).
    const own = asked.get(b.item) ?? listed.get(b.item);
    // A note about the page is no answer: it went onto the lower edge of a coloured square as if that were a blank
    // (Windows, 2026-12-25).
    if (own === undefined && items[b.item]?.note) continue;
    let best = own !== undefined && !used.has(own) && paper[own] === ground ? { i: own, l: blanks[own] } : null;
    if (!best) blanks.forEach((l, i) => {
      // Near the block, anywhere to its left on the same printed line (an answer the planner put in the margin), or
      // on the printed line just above it when the block sits under that blank (it slid one line down).
      const above = l.y < b.y - 6 * k && l.y >= b.y - b.h * 1.8 && l.x0 < b.x + b.w && l.x1 > b.x;
      // ... or on the printed line just below, under the block, when it was written one line too high.
      const below = l.y > b.y + b.h + 24 * k && l.y <= b.y + b.h * 2.8 && l.x0 < b.x + b.w && l.x1 > b.x;
      // Another question's blank is never taken (Windows v17, 2026-12-25: five answers each one question down).
      if (used.has(i) || owned.has(i) || paper[i] !== ground || (l.y < b.y - 6 * k && !above) || (l.y > b.y + b.h + 24 * k && !below) || l.x0 > b.x + b.w + 60 * k) return;
      // Its line runs through the block's lower part, whatever its size; for a block in the margin right of the blank,
      // anywhere from a little above the block to just under it (a margin list is spaced its own way).
      const right = l.x1 <= b.x + 4 * k;
      const sameLine = right ? l.y >= b.y - b.h * 0.4 && l.y <= b.y + b.h + 10 * k : l.y >= b.y + b.h * 0.3 && l.y <= b.y + b.h + 10 * k;
      if (l.x1 < b.x - 30 * k && !sameLine) return;
      // A blank the block covers only at one end is less likely its own than one it spans (Mac, 2026-12-25: "watered",
      // its top on its own blank, went to the next one down, 13 px of which ran under its end).
      const ov = Math.max(0, Math.min(l.x1, b.x + b.w) - Math.max(l.x0, b.x)), miss = l.x1 > b.x + 4 * k ? (1 - ov / Math.max(1, l.x1 - l.x0)) * 30 * k : 0;
      const d = Math.abs(l.y - (b.y + b.h * 0.8)) + Math.max(0, l.x0 - b.x) * 0.3 + Math.max(0, b.x - l.x1) * 0.05 + (below ? 40 * k : 0) + miss;
      if (!best || d < best.d) best = { i, l, d };
    });
    if (!best) continue;
    used.add(best.i);
    const { l } = best;
    // A margin list's numbering ("2. watered") does not belong on the blank.
    if (l.x1 <= b.x + 4 * k && /^\s*\d+[.、)）]\s*\S/.test(t.lines[0])) {
      const before = t.lines[0];
      t.lines[0] = before.replace(/^\s*\d+[.、)）]\s*/, "");
      b.w *= [...t.lines[0]].length / Math.max(1, [...before].length);
    }
    // An answer longer than its blank is set smaller to fit it (down to 70 %), so it does not run over the print after.
    // Widths are estimates (a font may set Latin letters wider than 0.58 em): keep a tenth in hand, and centre only
    // an answer that clearly fits; a long one starts at the blank's left end.
    // At 70 % "the most important" still ran onto "(important)" (Mac m24, 2026-12-25); the width is estimated letter by letter (seatWidth), nearer the drawn one than 0.58 em each.
    const room = l.x1 - l.x0 - 8 * k, est = seatWidth(t.lines[0], t.size);
    // No floor by share: the planner may send an answer at twice the print size (33 px, Mac m26), and half of that
    // still ran past its blank; only a legible minimum (10 px) stops the fit.
    if (est > room * 0.9) { const f = Math.max(Math.min(1, (10 * k) / t.size), (room * 0.9) / est); t.size = r1v(t.size * f); b.w *= f; b.h *= f; }
    const w = seatWidth(t.lines[0], t.size);
    // Centred, so a rule that starts right after "=" keeps the answer off it ("a(a+2)(a-2)", Mac m25).
    const x = r1v((l.x0 + l.x1 - w) / 2), y = r1v(l.y - t.size * 1.12 - 2 * k);
    b.x += x - t.x; b.y += y - t.y; t.x = x; t.y = y; t.seated = true;
    out.push(b.item + 1);
  }
  return out;
}
const r1v = (v) => Math.round(v * 10) / 10;
// A one-line answer's drawn width, roughly, by kind of letter (the board's font): CJK a full em, a space or a narrow
// letter about a third, capitals and digits 0.62, the other Latin letters about half.
const seatWidth = (text, size) => [...String(text ?? "")].reduce((w, ch) => w + size * (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 1 : /[\s.,:;'|!ijlft()\[\]]/.test(ch) ? 0.33 : /[A-Z0-9mwMW≥≤=+√π]/.test(ch) ? 0.64 : 0.53), 0);

/** Moves each underline down (up to about 24 points) to the first row under it that is free of print. */
export function snapUnderlines(look, paths) {
  if (!look?.grid) return 0;
  const k = look.dpi ?? 1, step = 2 * k;
  let moved = 0;
  for (const p of paths.filter((x) => x.underline && !x.snapped && x.pts.length >= 2)) {
    const xs = p.pts.map((q) => q[0]), y = p.pts.reduce((a, q) => a + q[1], 0) / p.pts.length;
    const band = (dy) => ({ x: Math.min(...xs), y: y + dy - k, w: Math.max(...xs) - Math.min(...xs), h: 2 * k });
    if (inkShare(look, band(0)) < 0.2) continue;
    for (let dy = step; dy <= 24 * k; dy += step) {
      if (inkShare(look, band(dy)) < 0.2) { p.pts = p.pts.map(([x, yy]) => [x, r1(yy + dy + k)]); moved++; break; }
    }
  }
  return moved;
}

/** Text blocks still over print: into the nearest empty area of the look that holds them. Returns their item numbers. */
export function relocateTexts(look, texts, boxes, { limit = LIMIT } = {}) {
  if (!look?.grid || !look.empty?.length) return [];
  const s = look.display.width / look.image.width;
  const areas = look.empty.map((a) => ({ x: look.display.x + a.x * s, y: look.display.y + a.y * s, w: a.w * s, h: a.h * s }));
  const taken = [];
  const out = [];
  for (const b of boxes.filter((x) => x.kind === "text")) {
    const t0 = texts.find((x) => x.item === b.item);
    if (!t0 || t0.seated || printShare(look, b, t0) <= limit) continue;
    const pad = 8 * (look.dpi ?? 1);
    let best = null;
    for (const a of areas) {
      if (a.w < b.w + 2 * pad || a.h < b.h + 2 * pad || (t0.off && meet(a, t0.off))) continue; // never on the thing it is about (shape-box.js)
      // The spot in the area nearest the block, below anything already moved there.
      const below = taken.filter((t) => t.area === a).reduce((m, t) => Math.max(m, t.bottom), a.y + pad);
      const x = Math.min(Math.max(b.x, a.x + pad), a.x + a.w - b.w - pad), y = Math.min(Math.max(b.y, below), a.y + a.h - b.h - pad);
      if (y < below - 0.5) continue;
      const d = Math.hypot(x - b.x, y - b.y);
      if (!best || d < best.d) best = { a, x, y, d };
    }
    if (!best) continue;
    const dx = best.x - b.x, dy = best.y - b.y;
    for (const t of texts.filter((x) => x.item === b.item)) { t.x = r1(t.x + dx); t.y = r1(t.y + dy); }
    Object.assign(b, { x: best.x, y: best.y });
    taken.push({ area: best.a, bottom: best.y + b.h + pad });
    out.push(b.item + 1);
  }
  return out;
}

const meet = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** "item 3 (text) overlaps item 5 (axes)": a text block more than a fifth covered by another text block or by axes (shapes
 * hold their own labels, so only those two count). A graph's own formula lies inside its axes' box by nature, and labels.js
 * keeps it off their strokes: named here, every graph with one was asked for twice (macOS, 2026-12-26). */
export function selfOverlaps(boxes, paths = [], texts = []) {
  const out = [];
  // A drawn line or curve through a block of text (a graph's line across the working): test the strokes themselves,
  // not their bounding boxes, which a slanted line makes far too big. Figure labels sit on their lines by design.
  const cross = (r, [x0, y0], [x1, y1]) => {
    for (let k = 0; k <= 16; k++) { const x = x0 + ((x1 - x0) * k) / 16, y = y0 + ((y1 - y0) * k) / 16; if (x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1) return true; }
    return false;
  };
  for (const t of texts.filter((x) => x.lines.length > 1)) {
    // Each line by its own width: a short last line ("答案：B") leaves room beside it.
    const rs = t.lines.map((l, i) => ({ x0: t.x + 2, x1: t.x + textWidth(l, t.size) - 2, y0: t.y + (i * 1.3 + 0.2) * t.size, y1: t.y + (i * 1.3 + 0.95) * t.size }));
    const hit = paths.find((p) => p.item !== t.item && !p.fill && !p.underline && p.pts.some((q, i) => i > 0 && rs.some((r) => cross(r, p.pts[i - 1], q))));
    if (hit) out.push(`item ${t.item + 1} (text) is crossed by the stroke of item ${hit.item + 1}: move the figure or the text apart`);
  }
  for (const t of boxes.filter((b) => b.kind === "text" && b.w * b.h > 0)) {
    for (const o of boxes.filter((b) => b.kind === "text" || b.kind === "axes")) {
      if (o.item === t.item || meet(t, o) / (t.w * t.h) <= 0.2 || (o.kind === "axes" && texts.some((x) => x.item === t.item && x.label))) continue;
      out.push(`item ${t.item + 1} (text) overlaps item ${o.item + 1} (${o.kind})`);
      break;
    }
  }
  return out;
}

/**
 * Working written in an empty area stays in it: a text block that starts in one of the look's empty areas and runs
 * past its right edge (onto the page beside it, where white working on white paper cannot be read) is set smaller
 * to fit, down to three quarters of its size; past that it is named. Returns {fitted, over} item numbers.
 */
export function fitToAreas(look, texts, boxes) {
  const out = { fitted: [], over: [] };
  if (!look?.empty?.length) return out;
  const s = look.display.width / look.image.width, pad = 8 * (look.dpi ?? 1);
  const areas = look.empty.map((a) => ({ x: look.display.x + a.x * s, y: look.display.y + a.y * s, w: a.w * s, h: a.h * s }));
  for (const b of boxes.filter((x) => x.kind === "text")) {
    const t = texts.find((x) => x.item === b.item);
    const a = t && !t.seated && areas.find((r) => b.x >= r.x - pad && b.x < r.x + r.w && b.y >= r.y - pad && b.y < r.y + r.h);
    if (!a || b.x + b.w <= a.x + a.w - pad) continue;
    if (isNote(t) || t.note) { out.over.push(b.item + 1); continue; } // a sentence is broken into lines, a note for a mark moves: neither is set smaller (place-note.js)
    const k = Math.max(0.75, (a.x + a.w - pad - b.x) / b.w);
    t.size = Math.round(t.size * k * 10) / 10; b.w *= k; b.h *= k;
    (b.x + b.w <= a.x + a.w - pad + 1 ? out.fitted : out.over).push(b.item + 1);
  }
  return out;
}

/**
 * Short labels of a figure that run into each other ("150°" over the point letter "A", read as "A50°") move apart
 * sideways: the later one steps away from the earlier by what they overlap. Returns the moved items' numbers.
 */
export function separateLabels(texts) {
  const out = [], box = (t) => { const [[x0, y0], [x1, y1]] = textCorners(t); return { x0, y0, x1, y1 }; };
  const labels = texts.filter((t) => t.lines.length === 1 && [...t.lines[0]].length <= 8);
  labels.forEach((t, i) => {
    if (t.seated) return; // an answer on its blank stays; the other label makes way
    // Axes' numbers and letters keep to their ticks: pushed sideways here the y axis's "−1" sat on the axis (Mac m24
    // function-3, 2026-12-25); clearLabels sees to their clashes and leaves out a tick's number that has no room.
    if (t.of === "axes") return;
    for (const o of labels.slice(0, i)) {
      const a = box(t), b = box(o), w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (w <= 0 || h <= t.size * 0.3) continue;
      t.x += (a.x0 + a.x1 >= b.x0 + b.x1 ? 1 : -1) * (w + t.size * 0.5); // widths are estimates: leave half an em
      out.push(t.item + 1);
    }
  });
  return out;
}
