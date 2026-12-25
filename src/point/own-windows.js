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
