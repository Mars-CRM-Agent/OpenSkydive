// Whether the look's window can bound the board (docs/screen-board.md). The window comes from the system's window list
// and can be the wrong one: on Windows a test window of another process that showed nothing sat above the page in
// z-order (2026-12-24), and with it as the area the board pushed answers off their blanks into a box of 746 × 353.
// What the planner aimed at is the better witness: when any item it placed lies outside the window, the window is not
// the page it wrote on, and the board neither keeps to it nor anchors to it.

const fin = Number.isFinite;

// Every point an item names, in the items' own space.
function anchors(it) {
  const out = [];
  if (fin(it?.x) && fin(it?.y)) out.push([it.x, it.y]);
  for (const k of ["from", "to", "center"]) if (Array.isArray(it?.[k]) && fin(it[k][0]) && fin(it[k][1])) out.push(it[k]);
  for (const k of ["points", "pts"]) if (Array.isArray(it?.[k])) for (const p of it[k]) if (Array.isArray(p) && fin(p[0]) && fin(p[1])) out.push(p);
  return out;
}

/**
 * true when the look's window holds every item's points (within a margin), false when it holds not all of them, null
 * when there is no window. toItem / toItemY map screen points into the items' space.
 */
export function windowHolds(look, items, { toItem = (v) => v, toItemY = toItem, margin = 12 } = {}) {
  const w = look?.window;
  if (!(w?.width > 0 && w?.height > 0)) return null;
  const x0 = toItem(w.x) - margin, x1 = toItem(w.x + w.width) + margin, y0 = toItemY(w.y) - margin, y1 = toItemY(w.y + w.height) + margin;
  // Axes and figures drawn on them are placed by their own origin; their points are in units, not on the screen.
  const on = (Array.isArray(items) ? items : []).filter((it) => it && it.on !== "axes");
  return on.flatMap(anchors).every(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
}

/** The look without its window (a shallow copy), for the rules that keep to it or read below it. */
export const withoutWindow = (look) => (look ? { ...look, window: null } : look);
