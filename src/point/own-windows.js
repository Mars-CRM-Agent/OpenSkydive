// OpenSkydive's own windows (the command bar and its result cards) sit above every drawing: text placed under them
// cannot be read. The formula label of a graph was moved into free space that was the command bar's, so the graph
// showed with no formula (Windows v33, 2026-12-25). Windows looks list the windows; a look without the list changes
// nothing.
import { textCorners } from "./board.js";

const GAP = 8;

/** Screen rectangles [x0, y0, x1, y1] of OpenSkydive's visible windows in a look's window list. */
export function ownRects(windows) {
  if (!Array.isArray(windows)) return [];
  return windows
    .filter((w) => /^OpenSkydive/i.test(String(w?.owner ?? "")) && w.shows !== false && !w.cloak && w.width > 0 && w.height > 0)
    .map((w) => [w.x, w.y, w.x + w.width, w.y + w.height]);
}

/** Moves each text that lies under one of those windows to just below it; returns the moved items' indexes. */
export function offOwnWindows(rects, texts) {
  const moved = [];
  if (!rects?.length) return moved;
  for (const t of texts) {
    for (let pass = 0; pass < rects.length; pass++) {
      const [[x0, y0], [x1, y1]] = textCorners(t);
      const r = rects.find((q) => x0 < q[2] && x1 > q[0] && y0 < q[3] && y1 > q[1]);
      if (!r) break;
      t.y += r[3] + GAP - y0;
      if (!moved.includes(t.item)) moved.push(t.item);
    }
  }
  return moved;
}

/** A rectangle drawn round one of those windows frames OpenSkydive itself, never the user's screen: it is dropped. */
export function dropOwnFrames(rects, paths, items) {
  const dropped = [];
  if (!rects?.length) return dropped;
  for (let k = paths.length - 1; k >= 0; k--) {
    const p = paths[k];
    if (items[p.item]?.type !== "rect" || !p.pts?.length) continue;
    const xs = p.pts.map((q) => q[0]), ys = p.pts.map((q) => q[1]);
    const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    if (rects.some((r) => cover(b, r) > 0.6 && area(b) < 2.5 * area(r))) { paths.splice(k, 1); if (!dropped.includes(p.item)) dropped.push(p.item); }
  }
  return dropped;
}

const area = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
// The share of window r that box b covers.
const cover = (b, r) => area([Math.max(b[0], r[0]), Math.max(b[1], r[1]), Math.min(b[2], r[2]), Math.min(b[3], r[3])]) / (area(r) || 1);
