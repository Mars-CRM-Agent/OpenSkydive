// Marks made away from the page, on another app's window. Placed by the planner far right of the page, an analysis
// stood on a Word document while its ring sat on the page; a fix moved an underline off the page onto the document
// below it; each time the run said done (Windows, 2026-12-29). Moved back in by the program, such a note covered the
// half of the picture it was about, so each is named instead: the run fixes it once or ends with the app's existing
// "not finished". Only a look that lists every window and the one in front (Windows) can tell (own-windows.js
// otherWindows); a macOS look lists only the windows over the page, and nothing changes there.
import { textWidth } from "./board.js";

const inside = ([x, y], r, m = 0) => x >= r.x - m && x <= r.x + r.width + m && y >= r.y - m && y <= r.y + r.height + m;

/** Notes for the planner on items left wholly off the page, on other apps' windows: [] when none, or when it cannot be told. */
export function offPageNotes(look, paths, texts, items) {
  const page = look?.window, others = look?.others ?? [];
  if (!(page?.width > 0) || !others.length) return [];
  const spots = new Map(), add = (i, pts) => spots.set(i, [...(spots.get(i) ?? []), ...pts]);
  for (const p of paths) if (!p.casing && !p.fill && Number.isInteger(p.item)) add(p.item, p.pts);
  for (const t of texts) {
    const w = Math.max(...t.lines.map((l) => textWidth(l, t.size))), h = t.lines.length * t.size * 1.3;
    add(t.item, [[t.x, t.y], [t.x + w, t.y], [t.x, t.y + h], [t.x + w, t.y + h]]);
  }
  const off = [...spots].filter(([, pts]) => {
    const mid = [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
    return pts.every((q) => !inside(q, page, 12)) && others.some((o) => inside(mid, o));
  });
  return off.map(([i]) => `item ${i + 1} (${items[i]?.type ?? "mark"}) is in the wrong place: it is off the page, on another app's window`);
}
