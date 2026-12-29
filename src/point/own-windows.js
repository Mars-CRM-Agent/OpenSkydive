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

/**
 * The rectangles of other apps' windows that lie over the page's: a notice or a dialog. Working laid out in free space stood half
 * under a dialog's edge (macOS, 2026-12-27). A look that names them marks them `over`; a Windows look lists all, front to back.
 */
export function overRects(windows, window, display) {
  if (!Array.isArray(windows) || !window) return [];
  const at = windows.findIndex((w) => w.id != null && w.id === window.id), huge = (w) => w.width >= display.width * 0.9 && w.height >= display.height * 0.8;
  const meets = (w) => w.x < window.x + window.width && w.x + w.width > window.x && w.y < window.y + window.height && w.y + w.height > window.y;
  return windows.filter((w, i) => (w.over === true || (i < at && w.shows && !w.cloak)) && !/^OpenSkydive/i.test(String(w.owner ?? "")) && w.width >= 60 && w.height >= 40 && !huge(w) && meets(w)).map((w) => [w.x, w.y, w.x + w.width, w.y + w.height]);
}

/**
 * Other apps' visible windows besides the page, as {x, y, width, height}. Only a list that says which show and which is
 * in front (Windows) gives any, and only while the page is the window in front: a list can name the wrong window.
 */
export function otherWindows(windows, window) {
  if (!Array.isArray(windows) || !window || windows.find((w) => w.id === window.id)?.fg !== true) return [];
  return windows.filter((w) => w.id !== window.id && w.shows === true && !w.cloak && !/^OpenSkydive/i.test(String(w.owner ?? "")) && w.width >= 60 && w.height >= 40).map(({ x, y, width, height }) => ({ x, y, width, height }));
}

/** OpenSkydive's own rectangles as {x, y, w, h} in the look's picture. */
export function ownInPicture(look) {
  if (!look?.own?.length) return [];
  const { own, display: d, image } = look, k = image.width / d.width;
  return own.map((r) => ({ x: (r[0] - d.x) * k, y: (r[1] - d.y) * k, w: (r[2] - r[0]) * k, h: (r[3] - r[1]) * k }));
}

/**
 * The lines read on the picture without the words that stand on those windows. The command bar shows what the user just
 * said, so words named in a request were found on the bar first: the line meant for a message was drawn on it, and "line 2"
 * of a page was the bar's own row (Windows, 2026-12-26). look: {own, display, image}.
 */
export function withoutOwnWords(lines, { own, display, image }) {
  if (!own?.length || !Array.isArray(lines)) return lines;
  const boxes = ownInPicture({ own, display, image }), under = (x, y) => boxes.some((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
  return withoutTokens(lines, (t) => under(t[1] + t[3] / 2, t[2] + t[4] / 2));
}

/** Lines without the tokens [word, x, y, w, h] that `gone` names; a line left with none is dropped. */
export const withoutTokens = (lines, gone) => (!Array.isArray(lines) ? lines : lines.flatMap((l) => {
  const tokens = (l.tokens ?? []).filter((t) => !gone(t));
  return !l.tokens?.length || tokens.length === l.tokens.length ? [l] : tokens.length ? [{ ...l, text: tokens.map((t) => t[0]).join(" "), tokens }] : [];
}));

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
