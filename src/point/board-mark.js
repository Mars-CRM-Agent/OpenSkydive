// mark_screen's board calls (docs/screen-board.md): look (a picture of the screen for the planner), items
// (text blocks and exact shapes, drawn together and kept until cleared) and clear. One mark event carries a
// whole call: {type: "mark", shape: "board", board: {id, paths, texts, anchor}, x, y}, plus clear: true when the
// call first wipes what is there. Anchor is the front window of the look: the apps hide the drawings while
// another window is in front and drop them when it scrolls or moves (PointMarks.swift, BoardOverlay.cs).
import { randomUUID } from "node:crypto";
import { buildBoard, bounds, spaceOf, textCorners } from "./board.js";
import { bgAt, inkShare, nudgeTexts, placementWarnings } from "./check.js";
import { keepInArea, dropCutAnswers, cutQuestions, dropStrayAnswers } from "./keep-in.js";
import { blanksOf, fitToAreas, relocateTexts, seatOnBlanks, selfOverlaps, separateLabels, snapUnderlines } from "./place.js";
import { lineBoxes, placeByQuestion, withoutPrintedStrokes } from "./place-question.js";
import { placeByCue } from "./place-cue.js";
import { letterForCircles } from "./snap-bracket.js";
import { readingOrder, snapItems } from "./snap.js";
import { uniformFigures } from "./figure.js";
import { clearFigures, clearLabels } from "./labels.js";
import { windowHolds, withoutWindow } from "./window-trust.js";

// How long items wait for the look's words before they are drawn without them (they are usually ready long before).
export const OCR_WAIT_MS = 3000;
import { axesFirst, axesItems, flatItems, graphNotes, handGraph } from "./board-axes.js";
import { dropOwnFrames, offOwnWindows } from "./own-windows.js";
import { dump, forgetLook, latestLook, takeLook } from "./look.js";
import { CLEAR_EVENT } from "./board-clear.js";

const fin = Number.isFinite;

/** {text, image} for the planner: the screen as a picture, its coordinate space and its empty areas. */
export async function boardLook({ norm = false, take } = {}) {
  try {
    const r = await takeLook({ norm, ...(take && { take }) });
    return { text: r.text, image: r.image };
  } catch (e) { return { text: `error: could not see the screen: ${e.message}` }; }
}

/** Draws the items; returns the text the planner reads. */
export async function boardItems(args, emit, { look = latestLook(), os = process.platform } = {}) {
  const sp = spaceOf(look, { norm: !!look?.norm, dpi: look?.dpi ?? (os === "win32" ? 1.5 : 1) });
  // Circles and underlines onto the printed words they mean (snap.js), in the items' own space.
  const w0 = Date.now(), words = look?.ocr ? await Promise.race([look.ocr, new Promise((r) => setTimeout(r, OCR_WAIT_MS, null))]) : null, ocrWait = Date.now() - w0;
  const kx = look?.norm ? 1000 / look.image.width : 1, ky = look?.norm ? 1000 / look.image.height : 1;
  // An item without a type that is only a choice's label ("C.", "(C)") and answers no question is the circle round
  // that printed choice: a planner that left out every type got a green "C." written under the page (Mac, 2026-12-25).
  if (Array.isArray(args.items)) args.items = args.items.map((it) => (it && typeof it === "object" && it.type == null && it.q == null && /^\s*[(（]?[A-H][.．、)）]\s*$/.test(String(it.text ?? "")) ? { ...it, type: "circle" } : it));
  // A text item whose text is itself an item ({text: {x, y, text}}), as a planner wrote after a refused call (Mac, 2026-12-25).
  if (Array.isArray(args.items)) args.items = args.items.map((it) => (it?.text && typeof it.text === "object" && !Array.isArray(it.text) ? { ...it, ...it.text, type: it.type ?? "text" } : it));
  args.items = axesItems(axesFirst(flatItems(args.items)));
  const hand = handGraph(args.items);
  if (hand) return `error: nothing was drawn: ${hand}`;
  const graph = graphNotes(args.items);
  const snap = snapItems(args.items, words, { toItem: (v) => v * kx, toItemY: (v) => v * ky, fromItem: (v) => v / kx, fromItemY: (v) => v / ky, grid: look?.grid, window: look?.windowImg });
  // A circled choice gets its letter in the question's empty brackets when the planner left them empty (snap-bracket.js).
  if (look) snap.items = letterForCircles(snap.items, words ? readingOrder(words.filter((l) => l.tokens?.length)) : null, look.grid, { toItem: (v) => v * kx, toItemY: (v) => v * ky, fromItem: (v) => v / kx, fromItemY: (v) => v / ky });
  // A window that does not hold what the planner aimed at is not its page: no rule keeps to it (window-trust.js).
  const sx = look ? look.display.width / look.image.width : 1;
  const trusted = look ? windowHolds(look, snap.items, { toItem: (v) => ((v - look.display.x) / sx) * kx, toItemY: (v) => ((v - look.display.y) / sx) * ky }) : null;
  const lk = trusted === false ? withoutWindow(look) : look;
  // Answers that name their question may leave x, y out: they go to that question's blank (place-question.js).
  // Answers that are a form of the word printed after a blank, "(water)", go to that blank (place-cue.js).
  const blanks0 = look ? withoutPrintedStrokes(blanksOf(lk), words, lk) : [], toI = { toItem: (v) => ((v - look.display.x) / sx) * kx, toItemY: (v) => ((v - look.display.y) / sx) * ky };
  const placed0 = look ? placeByCue(placeByQuestion(snap.items, words, blanks0, lk, toI), words, blanks0, lk, toI) : snap.items;
  const { snapped } = snap;
  // Figures keep their proportions on a grid that is wider than it is tall (figure.js).
  const { items, figures } = uniformFigures(placed0, sp);
  const { paths, texts, warnings, boxes } = buildBoard(items, sp, { bg: (x, y) => bgAt(look, x, y) });
  dropOwnFrames(look?.own, paths, items); // no fix call for it: the rest of the drawing stands
  if (!paths.length && !texts.length) return `error: nothing to draw${warnings.length ? `: ${warnings.join("; ")}` : ""}`;
  // Fixes before anything shows (place.js): underlines under their print, text off the print.
  snapUnderlines(look, paths);
  // Answers on their blank or in their brackets are where they belong: no later rule moves them (t.seated).
  for (const t of texts) if (items[t.item]?.fixed) t.seated = true;
  // A caption written on axes ("y = x + 1 (x ≠ 1)") makes way for their strokes as a label does (it sat on the axis,
  // 2026-12-24).
  for (const t of texts) if (items[t.item]?.type === "text" && items[t.item]?.on === "axes") t.label = true;
  if (look) seatOnBlanks(lk, texts, boxes, items, words);
  const fit = look ? fitToAreas(look, texts, boxes) : { fitted: [], over: [] };
  const moved = look ? [...nudgeTexts(look, texts, boxes), ...relocateTexts(look, texts, boxes)] : [];
  separateLabels(texts);
  // Figures off the working they run into, then each label off strokes, points and other text (labels.js).
  const groups = [...figures.map((f) => f.items), ...axesGroups(items)];
  const area = look ? areaOf(lk) : null, fits = fitsOn(look);
  const inFigure = new Set(groups.flatMap((g) => [...g]));
  const cut = dropCutAnswers(texts, items, area), stray = look ? dropStrayAnswers(texts, items, inFigure) : [];
  for (const q of cutQuestions(words, lk, items, texts, area)) if (!cut.includes(q)) cut.push(q);
  for (let k = boxes.length - 1; k >= 0; k--) if (cut.includes(String(items[boxes[k].item]?.q)) && !texts.some((t) => t.item === boxes[k].item)) boxes.splice(k, 1);
  // Everything back inside the window first (keep-in.js), then figures and labels make way for each other there.
  const cleared = [...keepInArea(paths, texts, groups, area), ...clearFigures(paths, texts, groups, { area, fits }), ...clearLabels(paths, texts, { area, fits, axes: new Set(axesGroups(items).map((g) => Math.min(...g))), only: (t) => t.label === true || inFigure.has(t.item) })];
  for (const i of new Set(cleared)) refreshBox(boxes, i, paths, texts);
  for (const i of offOwnWindows(look?.own, texts)) refreshBox(boxes, i, paths, texts);
  const all = bounds([...paths.flatMap((p) => p.pts), ...texts.flatMap(textCorners)]);
  const lw = lk?.window, anchor = lw ? { id: lw.id, pid: lw.pid, x: lw.x, y: lw.y, width: lw.width, height: lw.height } : null;
  // The page's printed lines inside the window, [x0, y0, x1, y1]: the result card keeps off them as well as off the
  // writing (the window itself filled the screen, so avoiding it left the card on question 1, Windows v18, 2026-12-25).
  const print = words?.length && area ? lineBoxes(words, lk).filter((b) => b.x0 >= area.x0 && b.x1 <= area.x1 && b.y0 >= area.y0 && b.y1 <= area.y1).map((b) => [b.x0, b.y0, b.x1, b.y1].map(Math.round)) : [];
  const board = { id: randomUUID().slice(0, 8), paths, texts, ...(anchor && { anchor }), ...(print.length && { print }) };
  // A call that writes the same words again (a fix sent without clear) replaces the board instead of doubling it.
  const said = new Set(texts.flatMap((t) => t.lines));
  const again = look?.lastWords ? [...said].filter((w) => look.lastWords.has(w)).length : 0;
  const replace = args.clear === true || (said.size > 0 && again >= Math.max(1, said.size / 2));
  if (look) look.lastWords = said;
  emit({ type: "mark", shape: "board", x: Math.round(all.x + all.w / 2), y: Math.round(all.y + all.h / 2), ...(replace && { clear: true }), board });
  const placed = look ? placementWarnings(look, boxes, texts) : [];
  const notes = [...graph, ...warnings, ...placed, ...selfOverlaps(boxes, paths, texts), ...fit.over.map((n) => `item ${n} (text) runs out of its empty area onto the page: break its long lines`)];
  // One fix call per look: after it, what is left is reported, not asked for again (each call costs a model turn).
  const ask = notes.length > 0 && !(look?.fixes > 0);
  if (ask && look) look.fixes = 1;
  const left = cut.length ? `Question(s) ${cut.join(", ")}: the blank is cut off by the window's edge, so the answer was not written; say in your reply that it needs a scroll. ` : "";
  const unseen = stray.length ? `Answer(s) ${stray.map((w) => `"${w}"`).join(", ")}: no blank for it is visible (another window may cover it), so it was not written; say so in your reply. ` : "";
  const shifted = moved.length ? `Text item(s) ${[...new Set(moved)].join(", ")} were moved off the print. ` : "";
  dump(`${Date.now()}-board`, { look: look?.at ?? null, items: args.items, notes, moved, ask, snapped, ocr_ms: look?.ocrMs ?? null, ocr_wait_ms: ocrWait, words: words?.length ?? null, window_trusted: trusted, board });
  const where = look ? "on the screen" : "at those screen coordinates (no look was taken, so they are screen coordinates)";
  return `ok: ${texts.length} text block(s) and ${paths.length} stroke(s) are drawn ${where} and stay until the user clears them. ${shifted}${left}${unseen}` +
    (ask ? `Fix now: ${notes.join("; ")}. Call mark_screen once more with clear true and every item, these moved to free space; then answer. ` : `${notes.length ? `Left as drawn: ${notes.join("; ")}. ` : ""}Do not look again to check; answer in one short sentence. `) +
    "Never repeat the answers in your reply: they are on the screen.";
}

// Each axes item with the items drawn on it (on: "axes", up to the next axes).
function axesGroups(items) {
  const out = [];
  (Array.isArray(items) ? items : []).forEach((it, i) => {
    if (it?.type === "axes") out.push(new Set([i]));
    else if (it?.on === "axes" && out.length) out.at(-1).add(i);
  });
  return out;
}

// An item's box after its strokes or texts moved.
function refreshBox(boxes, i, paths, texts) {
  const b = boxes.find((x) => x.item === i);
  const own = [...paths.filter((p) => p.item === i).flatMap((p) => p.pts), ...texts.filter((t) => t.item === i).flatMap((t) => textCorners(t))];
  if (b && own.length) Object.assign(b, bounds(own));
}

/** clear only: wipe the board. */
export function boardClear(emit) {
  forgetLook();
  emit(CLEAR_EVENT);
  return "ok: the writing on the screen is cleared.";
}

/** markScreen's board branch, or null when the call is a classic mark (ring, shape, strokes). */
export async function boardCall(args, emit, { os, norm = false, take } = {}) {
  // look: true with items is a drawing: the planner meant to draw, and a look alone drew nothing while the run said
  // the graph was drawn (Windows voice, 2026-12-25).
  if (args.look === true && !(Array.isArray(args.items) && args.items.length)) return boardLook({ norm, take });
  if (Array.isArray(args.items)) return await boardItems(args, emit, { os });
  if (args.clear === true && !fin(args.x) && !args.strokes) return boardClear(emit);
  return null;
}

// Where a figure or label may move: the looked-at window, within the picture.
function areaOf(look) {
  const d = look.display, w = look.window;
  const a = { x0: d.x, y0: d.y, x1: d.x + d.width, y1: d.y + d.height };
  if (!(w?.width > 0 && w?.height > 0)) return a;
  return { x0: Math.max(a.x0, w.x), y0: Math.max(a.y0, w.y), x1: Math.min(a.x1, w.x + w.width), y1: Math.min(a.y1, w.y + w.height) };
}

// A figure or label may move only onto the background it was on, and onto no print: an open point keeps its fill,
// and nothing lands on the page's words.
function fitsOn(look) {
  if (!look?.grid) return () => true;
  const lum = (x, y) => parseInt(bgAt(look, x, y).slice(1, 3), 16);
  const box = (b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
  return (b, was) => {
    const bg = lum((was.x0 + was.x1) / 2, (was.y0 + was.y1) / 2);
    const spots = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1], [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]];
    return spots.every(([x, y]) => Math.abs(lum(x, y) - bg) < 60) && inkShare(look, box(b)) <= Math.max(0.05, inkShare(look, box(was)) + 0.02);
  };
}
