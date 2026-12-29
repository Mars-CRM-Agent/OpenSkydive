// Placement check for the screen board: a text item must not cover print. Each text block's box (screen
// coordinates, from board.js) is laid on the look's ink grid (look.js); a block whose box is mostly print is
// named back to the planner with the nearest empty area, so it can move it in the same turn. Shapes are not
// checked: a circle round a choice or a line under a sentence sits on print on purpose. Items drawn off the
// picture (another display) are named too.
import { textWidth } from "./board.js";

const fin = Number.isFinite;
// A piece of a text line more than half covered by print covers it (a blank's underline is about a third).
export const LIMIT = 0.5;
// A sentence has no blank to sit on: half over a printed line, both are unreadable, and it still passed as "off the
// print" (2026-12-25). Working with maths in it keeps the wider limit: it goes beside the question it solves.
const NOTE_LIMIT = 0.2;
export const isNote = (t) => !!t && !t.seated && !t.label && !t.of && [...t.lines.join("")].length > 14 && !/[=≠≥≤<>⇒√∠∴^]/.test(t.lines.join(""));
// t.note: words of a request to mark something on the page (quoted.js), however short: "这里要注意" was left half over a
// printed line as if it were an answer on its blank (macOS, 2026-12-26).
export const limitOf = (t) => (isNote(t) || (t?.note && !t.seated && !t.label) ? NOTE_LIMIT : LIMIT);

/** Screen box -> grid cells it covers; null when the look is missing. */
function cells(look, b) {
  const s = look.display.width / look.image.width, g = look.grid;
  const x0 = Math.floor((b.x - look.display.x) / s / g.cell), y0 = Math.floor((b.y - look.display.y) / s / g.cell);
  const x1 = Math.ceil((b.x + b.w - look.display.x) / s / g.cell), y1 = Math.ceil((b.y + b.h - look.display.y) / s / g.cell);
  return { x0, y0, x1, y1, off: x0 < 0 || y0 < 0 || x1 > g.cols || y1 > g.rows };
}

/** Share of a screen box's grid cells that hold print (0-1). */
export function inkShare(look, b) {
  const c = cells(look, b), g = look.grid;
  let n = 0, ink = 0;
  for (let y = Math.max(0, c.y0); y < Math.min(g.rows, c.y1); y++) for (let x = Math.max(0, c.x0); x < Math.min(g.cols, c.x1); x++) { n++; ink += g.ink[y * g.cols + x]; }
  return n ? ink / n : 0;
}

/**
 * How much a text block covers print: the worst share over its lines, each line cut into pieces two grid cells
 * wide, so a long line whose tail runs onto a page counts, and an answer sitting on a blank's underline (one
 * row of its cells) does not. texts: the block's lines (board.js texts entries); without them the box as a whole.
 */
export function printShare(look, b, text) {
  if (!text) return inkShare(look, b);
  const g = look.grid, s = look.display.width / look.image.width, piece = 2 * g.cell * s, lineH = text.size * 1.3;
  let worst = 0;
  text.lines.forEach((line, i) => {
    const w = textWidth(line, text.size), y = b.y + i * lineH;
    for (let x = b.x; x < b.x + w; x += piece) worst = Math.max(worst, inkShare(look, { x, y, w: Math.min(piece, b.x + w - x), h: lineH }));
  });
  return worst;
}

/** Warnings for the planner: text blocks over print, items off the picture. */
export function placementWarnings(look, boxes, texts) {
  if (!look?.grid) return [];
  const out = [];
  for (const b of boxes) {
    if (![b.x, b.y, b.w, b.h].every(fin)) continue;
    if (cells(look, b).off) { out.push(`item ${b.item + 1} (${b.kind}) is partly off the picture`); continue; }
    if (b.kind !== "text") continue;
    const t = texts.find((x) => x.item === b.item);
    // An answer seated on its blank is where it belongs: told it "covers print", a planner moves it off (Mac, 2026-12-25).
    if (t?.seated || t?.plate) continue; // on a plate of its own, by its mark (place-note.js)
    const share = printShare(look, b, t);
    if (share > limitOf(t)) {
      out.push(`item ${b.item + 1} (text "${(t?.lines[0] ?? "").slice(0, 24)}") covers print (${Math.round(share * 100)}% of its box): move it next to the print or into an empty area`);
    }
  }
  return out;
}

/** The background colour under a screen point, as #RRGGBB grey (open points are filled with it). */
export function bgAt(look, x, y) {
  if (!look?.grid) return "#FFFFFF";
  const s = look.display.width / look.image.width, g = look.grid;
  const c = Math.min(g.cols - 1, Math.max(0, Math.floor((x - look.display.x) / s / g.cell)));
  const r = Math.min(g.rows - 1, Math.max(0, Math.floor((y - look.display.y) / s / g.cell)));
  const v = Math.round(g.lum[r * g.cols + c]).toString(16).padStart(2, "0").toUpperCase();
  return `#${v}${v}${v}`;
}

/**
 * Moves each text block that covers print to the nearest spot close by (up to about 60 x 24 points) where it
 * does not, before anything is drawn: a planner's estimate on a page picture is often a few points off, and an
 * answer starting on the last printed character of a line is moved just past it. Returns the moved item numbers.
 */
export function nudgeTexts(look, texts, boxes, { limit = LIMIT } = {}) {
  if (!look?.grid) return [];
  const moved = [], k = look.dpi ?? 1;
  for (const b of boxes) {
    const t = texts.find((x) => x.item === b.item);
    if (b.kind !== "text" || !t || t.seated || printShare(look, b, t) <= limit) continue;
    let best = null;
    for (let dy = -24; dy <= 24; dy += 4) for (let dx = -16; dx <= 60; dx += 4) {
      const share = printShare(look, { ...b, x: b.x + dx * k, y: b.y + dy * k }, t);
      const cost = Math.hypot(dx, dy * 1.5);
      if (share <= limit && (!best || cost < best.cost)) best = { dx: dx * k, dy: dy * k, cost };
    }
    if (!best) continue;
    for (const t of texts.filter((x) => x.item === b.item)) { t.x = Math.round((t.x + best.dx) * 10) / 10; t.y = Math.round((t.y + best.dy) * 10) / 10; }
    b.x += best.dx; b.y += best.dy;
    moved.push(b.item + 1);
  }
  return moved;
}
