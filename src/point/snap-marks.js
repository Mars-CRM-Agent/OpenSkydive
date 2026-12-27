// Boxes, lines and arrows on the print they mean, as circles and underlines already are (snap.js). With text (the
// printed words), the mark goes to where the page really shows them; without, a box that cuts through a printed line
// takes the whole line in, and a mark given as one spot takes the printed line at that spot. ocr: the look's lines
// [{tokens: [[text, x, y, w, h], ...]}] in picture pixels; to / from convert between those and the items' space.
import { arrowTo } from "./arrow-tail.js";
import { findText, readingOrder } from "./snap.js";

const fin = Number.isFinite;
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const boxOf = (ts) => {
  const x = Math.min(...ts.map((t) => t[1])), y = Math.min(...ts.map((t) => t[2]));
  return { x, y, w: Math.max(...ts.map((t) => t[1] + t[3])) - x, h: Math.max(...ts.map((t) => t[2] + t[4])) - y };
};
const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const away = (b, x, y) => Math.hypot(Math.max(0, b.x - x, x - b.x - b.w), Math.max(0, b.y - y, y - b.y - b.h));
const NEAR = 40; // picture pixels between a spot and the printed line it means
const bare = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const COPY = 6; // letters: shorter words may be an answer that repeats a printed one

/**
 * Returns {items, lost, snapped}: lost, the indexes of items that name print or a spot and have no coordinates of
 * their own, for which nothing was found. kind: the mark the whole call names, or null.
 */
export function snapMarks(items, ocr, { kind = null, toX = (v) => v, toY = toX, fromX = (v) => v, fromY = fromX, window: win = null, own = [] } = {}) {
  const lines = ocr?.length ? readingOrder(ocr.filter((l) => l.tokens?.length)) : [];
  const inWin = (b) => !win || (b.x + b.w / 2 >= win.x && b.x + b.w / 2 <= win.x + win.w && b.y + b.h / 2 >= win.y && b.y + b.h / 2 <= win.y + win.h);
  const rows = lines.map((l) => boxOf(l.tokens)).filter(inWin);
  const lost = [], snapped = [];
  const find = (text, at) => {
    // A copy broken over two lines has no box of its own: the frame went round both whole lines (Windows, 2026-12-26).
    const found = findText(lines, text), unbroken = found.filter((h) => h.lines.length === 1), boxes = (hs) => hs.map((h) => boxOf(h.lines.flat())), mine = [unbroken, found].map((hs) => boxes(hs).filter(inWin)).find((b) => b.length), all = mine ?? boxes(found);
    if (!at) return all[0];
    // The same sentence stands on the page several times: the one on the row the spot is on, before one that is only nearer
    // (an arrow to the end of its row went to the next paragraph's copy; macOS, 2026-12-26).
    const row = all.filter((b) => Math.abs(b.y + b.h / 2 - at[1]) < b.h * 0.75);
    return (row.length ? row : all).sort((a, b) => away(a, ...at) - away(b, ...at))[0];
  };
  const rowAt = (x, y) => { const r = rows.map((b) => ({ b, d: away(b, x, y) })).sort((a, b) => a.d - b.d)[0]; return r && r.d <= NEAR ? r.b : null; };
  const tokens = lines.flatMap((l) => l.tokens), print = lines.map((l) => boxOf(l.tokens));
  // Round the words with a little room, but not through the words beside them on the line.
  const framed = (it, b) => {
    const beside = tokens.filter((t) => Math.min(t[2] + t[4], b.y + b.h) - Math.max(t[2], b.y) > 0.5 * Math.min(t[4], b.h));
    const room = Math.max(6, b.h * 0.35), py = Math.max(4, b.h * 0.25);
    const left = beside.reduce((n, t) => (t[1] + t[3] <= b.x + 2 ? Math.min(n, (b.x - t[1] - t[3]) / 2) : n), room), right = beside.reduce((n, t) => (t[1] >= b.x + b.w - 2 ? Math.min(n, (t[1] - b.x - b.w) / 2) : n), room);
    // Words at the window's very edge: the frame stays in it, a side off the screen is no box.
    const x0 = Math.max(b.x - Math.max(1, left), Math.min(b.x - 1, (win?.x ?? 0) + 5)), x1 = b.x + b.w + Math.max(1, right);
    return { ...it, x: toX(x0), y: toY(b.y - py), w: toX(x1 - x0), h: toY(b.h + 2 * py) };
  };
  // Words that are printed right there are the words to mark, not a note: written, they were a second copy over the
  // print, with no mark at all (Mac, 2026-12-25).
  const meant = (it) => {
    if (!it || typeof it !== "object" || (it.type != null && it.type !== "text") || it.q != null || it.on === "axes" || bare(it.text).length < COPY) return it;
    const at = fin(it.x) && fin(it.y) ? [fromX(it.x), fromY(it.y)] : null;
    if (!at && it.type === "text") return it;
    const same = findText(lines, it.text).filter((h) => bare(h.lines.flat().map((t) => t[0]).join("")) === bare(it.text)).map((h) => boxOf(h.lines.flat()));
    if (!same.some((b) => !at || away(b, ...at) <= NEAR)) return it;
    const { size, ...rest } = it;
    return kind === "underline" ? { ...rest, type: "underline", from: [it.x ?? 0, it.y ?? 0], to: [(it.x ?? 0) + 1, it.y ?? 0] } : { ...rest, type: "rect" };
  };
  const out = items.map(meant).map((it, i) => {
    if (!it || typeof it !== "object" || it.on === "axes") return it;
    const text = typeof it.text === "string" && it.text.trim() ? it.text : null;
    const { near, ...rest } = it;
    if (it.type === "rect") {
      const sized = fin(it.x) && fin(it.y) && it.w > 0 && it.h > 0;
      const at = sized ? [fromX(it.x + it.w / 2), fromY(it.y + it.h / 2)] : fin(it.x) && fin(it.y) ? [fromX(it.x), fromY(it.y)] : null;
      const hit = text ? find(text, at) : !sized && at ? rowAt(...at) : null;
      if (hit) { snapped.push(i); return framed(rest, hit); }
      if (!sized) { lost.push(i); return it; }
      // A box through a printed line: the rows it covers by a third or more are wholly inside it.
      const own = { x: fromX(it.x), y: fromY(it.y), w: fromX(it.w), h: fromY(it.h) };
      const cut = rows.filter((b) => b.w <= own.w * 1.6 && overlap(own, b) > 0.33 * b.w * b.h && overlap(own, b) < 0.98 * b.w * b.h);
      if (!cut.length) return rest;
      const all = cut.reduce((a, b) => union(a, { x: b.x - 4, y: b.y - 3, w: b.w + 8, h: b.h + 6 }), own);
      snapped.push(i);
      return { ...rest, x: toX(all.x), y: toY(all.y), w: toX(all.w), h: toY(all.h) };
    }
    if (it.type === "arrow" && (text || (pair(it.from) && pair(it.to)))) {
      const tip = pair(it.to) ? [fromX(it.to[0]), fromY(it.to[1])] : null, tail = pair(it.from) ? [fromX(it.from[0]), fromY(it.from[1])] : null;
      // Words that are not on the page ("arrow tip") say nothing about where: the spot does.
      const named = text ? find(text, tip) : null, hit = named ?? (tip ? rowAt(...tip) : null);
      if (!hit) { if (!tip) lost.push(i); return rest; }
      // An arrow that names no words is changed only when it lies on print: it may point at a picture near them.
      if (!named && !(away(hit, ...(tail ?? tip)) < 24 || away(hit, ...tip) === 0)) return rest;
      const a = arrowTo(hit, { tail, at: named ? null : tip, print, win, own });
      snapped.push(i);
      return { ...rest, from: [toX(a.tail[0]), toY(a.tail[1])], to: [toX(a.tip[0]), toY(a.tip[1])] };
    }
    // A line that names printed words is an underline of them; snap.js puts it there.
    if (it.type === "line" && text) return { ...rest, type: "underline" };
    if (it.type === "underline" && near && !text) {
      const b = rowAt(fromX(it.from[0]), fromY(it.from[1]));
      if (!b) { lost.push(i); return it; }
      const y = b.y + b.h + Math.max(2, b.h * 0.12);
      snapped.push(i);
      return { ...rest, from: [toX(b.x), toY(y)], to: [toX(b.x + b.w), toY(y)], snapped: true, segments: [[[toX(b.x), toY(y)], [toX(b.x + b.w), toY(y)]]] };
    }
    if (it.type === "underline" && text && (near || !pair(it.from)) && !find(text, null)) lost.push(i);
    return near ? rest : it;
  });
  return { items: out, lost, snapped };
}
