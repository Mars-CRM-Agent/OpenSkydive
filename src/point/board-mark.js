// mark_screen's board calls (docs/screen-board.md): look (a picture of the screen for the planner), items
// (text blocks and exact shapes, drawn together and kept until cleared) and clear. One mark event carries a
// whole call: {type: "mark", shape: "board", board: {id, paths, texts, anchor}, x, y}, plus clear: true when the
// call first wipes what is there. Anchor is the front window of the look: the apps hide the drawings while
// another window is in front and drop them when it scrolls or moves (PointMarks.swift, BoardOverlay.cs).
import { randomUUID } from "node:crypto";
import { buildBoard, bounds, spaceOf, textCorners } from "./board.js";
import { bgAt, inkShare, nudgeTexts, placementWarnings, printShare } from "./check.js";
import { keepInArea, dropCutAnswers, cutQuestions, dropStrayAnswers } from "./keep-in.js";
import { blanksOf, fitToAreas, relocateTexts, seatOnBlanks, selfOverlaps, separateLabels, snapUnderlines } from "./place.js";
import { lineBoxes, placeByQuestion, withoutPrintedStrokes } from "./place-question.js";
import { placeByCue } from "./place-cue.js";
import { letterForCircles } from "./snap-bracket.js";
import { findText, readingOrder, snapItems } from "./snap.js";
import { uniformFigures } from "./figure.js";
import { clearFigures, clearLabels } from "./labels.js";
import { windowHolds, withoutWindow } from "./window-trust.js";
import { aim } from "./aim.js";
import { keepWorking } from "./kept-working.js";
import { snapMarks } from "./snap-marks.js";
import { marksPage } from "./page-mark.js";
import { strayItems } from "./stray-items.js";
import { quotedItems } from "./quoted.js";
import { keepAnswers, kindOf } from "./tidy-items.js";
import { workedAnswers } from "./worked-answer.js";
import { tailsOffNotes } from "./arrow-tail.js";
import { hiddenMarks } from "./hidden-marks.js";
import { offPageNotes, uprightUnderlines } from "./off-page.js";
import { layNotes, tieNotes } from "./place-note.js";
import { makeLegible, plate, readableSize } from "./legible.js";
import { axisNames } from "./axis-names.js";
import { graphFromAxes, isData } from "./data-items.js";
import { figureFault, foreignWorking, gravityFault, placesByName, plainNames } from "./figure-truth.js";
import { drawnByHand, figureMissing, forceArrows, graphFromHand, pictureValues, resultMissing, trackFromHand, workingMissing } from "./hand-drawn.js";
import { trackFromTimes } from "./hand-path.js";
import { starOf } from "./star.js";
import { graphMissing, placeFromHand, placeMissing, stretchFromWorking } from "./asked-place.js";
import { layOut, taken, pageRules } from "./lay-out.js";
import { bareAnswers, choiceAnswers, unanswered } from "./choice-answer.js";
import { wrongSums } from "./sums.js";

// How long items wait for the look's words before they are drawn without them (they are usually ready long before).
export const OCR_WAIT_MS = 3000;
// A mark on words the user named waits longer: drawn at the planner's spot it went through the line above and the run said done
// (a busy Mac read a dense page in 9 s, 2026-12-28).
export const OCR_NAMED_WAIT_MS = 12000;
import { axesFirst, axesItems, flatItems, graphNotes, handGraph, pixelUnits } from "./board-axes.js";
import { curveItems } from "./graph-formula.js";
import { dropOwnFrames, offOwnWindows, ownInPicture } from "./own-windows.js";
import { dump, forgetLook, takeLook } from "./look.js";
import { noteShown } from "./own-ink.js";
import { aroundShapes } from "./shape-box.js";
import { CLEAR_EVENT } from "./board-clear.js";

const fin = Number.isFinite;

/** {text, image} for the planner: the screen as a picture, its coordinate space and its empty areas. */
export async function boardLook({ norm = false, take } = {}) {
  try {
    const r = await takeLook({ norm, ...(take && { take }) });
    return { text: r.text, image: r.image };
  } catch (e) { return { text: `error: could not see the screen: ${e.message}` }; }
}

/**
 * Draws the items; returns the text the planner reads, or {text, image} with a new picture when they are sent back.
 * picture, state: aim.js. state.last says what came of the call: {drawn, texts, left} (agent/mark-run.js).
 */
export async function boardItems(args, emit, { picture, state = null, norm = false, take, os = process.platform } = {}) {
  if (state?.back) args.items = keepWorking(args.items, state.back);
  const given = Array.isArray(args.items) ? structuredClone(args.items) : null;
  const aimed = await aim(args, { picture, norm, state, ...(take && { take }) });
  const refuse = (r) => { if (state) Object.assign(state, { back: { items: given, why: r.error }, ...(!goodNow(state.last, given, args) && { last: { drawn: false, texts: 0, left: [r.error] } }), ...(r.look && { sent: r.look }) }); return r.image ? { text: r.error, image: r.image } : r.error; };
  if (aimed.error) return refuse(aimed);
  const { look } = aimed;
  look?.words?.();
  args.items = aimed.items;
  const sp = spaceOf(look, { norm: look?.norm, dpi: look?.dpi ?? (os === "win32" ? 1.5 : 1) });
  // Circles and underlines onto the printed words they mean (snap.js), in the items' own space.
  const named = marksPage(state?.said) && Array.isArray(args.items) && args.items.some((it) => ROUGH.includes(it?.type ?? it?.shape));
  const w0 = Date.now(), words = look?.ocr ? await Promise.race([look.ocr, new Promise((r) => setTimeout(r, named ? OCR_NAMED_WAIT_MS : OCR_WAIT_MS, null).unref?.())]) : null, ocrWait = Date.now() - w0;
  const kx = look?.norm ? 1000 / look.image.width : 1, ky = look?.norm ? 1000 / look.image.height : 1, toSize = (v) => (look?.norm === "live" ? v : v * kx); // a live planner's letter sizes are pixels
  // An item without a type that is only a choice's label ("C.", "(C)") and answers no question is the circle round
  // that printed choice: a planner that left out every type got a green "C." written under the page (Mac, 2026-12-25).
  if (Array.isArray(args.items)) args.items = args.items.map((it) => (it && typeof it === "object" && it.type == null && it.q == null && /^\s*[(（]?[A-H][.．、)）]\s*$/.test(String(it.text ?? "")) ? { ...it, type: "circle" } : it));
  // A text item whose text is itself an item ({text: {x, y, text}}), as a planner wrote after a refused call (Mac, 2026-12-25).
  if (Array.isArray(args.items)) args.items = args.items.map((it) => (it?.text && typeof it.text === "object" && !Array.isArray(it.text) ? { ...it, ...it.text, type: it.type ?? "text" } : it));
  args.items = pixelUnits(axesItems(axesFirst(flatItems(bareAnswers(args.items)))), look);
  if (look?.grid) args.items = axisNames(stretchFromWorking(placeFromHand(trackFromTimes(trackFromHand(graphFromHand(graphFromAxes(starOf(forceArrows(args.items, state?.said, { again: state?.refused > 0 }), { nx: sp.nx, ny: sp.ny, clear: (x0, y0, x1, y1) => inkShare(look, { x: sp.ox + x0 * sp.nx * sp.s, y: sp.oy + y0 * sp.ny * sp.s, w: (x1 - x0) * sp.nx * sp.s, h: (y1 - y0) * sp.ny * sp.s }) < 0.06 })), look))))), [state?.said, ...(words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join(""))]);
  else if (args.items.some?.(isData)) return refuse({ error: "error: nothing was drawn: the screen could not be seen, so there is no free place for the figure" });
  const inPicture = { toX: (v) => v * (look?.norm ? 1000 / look.image.width : 1), toY: (v) => v * (look?.norm ? 1000 / look.image.height : 1), fromX: (v) => v / (look?.norm ? 1000 / look.image.width : 1), fromY: (v) => v / (look?.norm ? 1000 / look.image.height : 1), window: look?.windowImg, own: ownInPicture(look) };
  args.items = strayItems(keepAnswers(args.items, words, state), words);
  args.items = choiceAnswers(args.items, words, { ...inPicture, said: state?.said, grid: look?.grid });
  args.items = quotedItems(args.items, { said: state?.said, lines: words, win: look?.windowImg, toX: inPicture.toX, toY: inPicture.toY });
  // Words named earlier in this request and not found then (read too late, 9 s on a busy Mac): a mark at a spot only now goes
  // onto the copy of them nearest that spot, once they are read (macOS, 2026-12-28).
  const late = state?.unfound?.length && words?.length ? state.unfound.find((t) => findText(words, t).length) : null;
  if (late) args.items = args.items.map((it) => (ROUGH.includes(it?.type) && !it.text && it.on !== "axes" ? { ...it, text: late } : it));
  const marks = snapMarks(args.items, words, { ...inPicture, kind: kindOf(args.shape) });
  // A box given as one spot on a balloon goes round it (shape-box.js); sent back, it cost a turn (macOS, 2026-12-26).
  const around = (items) => aroundShapes(items, { look, words, said: state?.said, ...inPicture });
  marks.lost = marks.lost.filter((i) => !(marks.items[i].type === "rect" && around([marks.items[i]])[0].w > 0));
  // For this request: the print it names is not on the screen as read.
  if (marks.lost.length && state) state.unfound = [...(state.unfound ?? []), ...marks.lost.map((i) => String(args.items[i]?.text ?? "")).filter(Boolean)];
  if (marks.lost.length && aimed.back && !(aimed.refused > 0)) return refuse(await aimed.back(`${marks.lost.map((i) => `item ${i + 1} (${args.items[i].type}${args.items[i].text ? ` "${String(args.items[i].text).slice(0, 24)}"` : ""})`).join(", ")} was not found as printed on the screen.`));
  args.items = plainNames(placesByName(around(marks.items)), { said: state?.said, words });
  if (look?.grid) args.items = curveItems(args.items, state?.said, args.label); // a curve with a formula is its graph (graph-formula.js), where graphs can be laid out
  const hand = handGraph(args.items, state?.said);
  if (hand) return `error: nothing was drawn: ${hand}`;
  const mem = state ?? look ?? {}, byHand = mem.refused > 1 ? "" : drawnByHand(args.items, { back: mem.refused > 0, said: state?.said, drawn: !!state?.last?.drawn }) || graphMissing(args.items, words);
  const open = !byHand && look?.grid && !(mem.refused > 0) ? [unanswered(args.items, words, { said: state?.said }), figureMissing(args.items, state?.said) || placeMissing(args.items, words), workingMissing(args.items, state?.said, !!state?.last?.drawn), pictureValues(args.items, words) || figureFault(args.items) || gravityFault(args.items, words) || foreignWorking(args.items, words, state?.said), wrongSums(args.items), resultMissing(args.items, words, state?.said)].filter(Boolean).join(" Also, ") : ""; // all at once: it goes back once
  if (open) { mem.refused = 1; return refuse({ error: `error: nothing was drawn: ${open}` }); }
  if (byHand) { mem.refused = (mem.refused ?? 0) + 1; return refuse({ error: `error: nothing was drawn: ${byHand}` }); }
  const graph = graphNotes(args.items);
  if (mem.refused > 1 && (drawnByHand(args.items, { back: true, said: state?.said, drawn: !!state?.last?.drawn }) || graphMissing(args.items, words))) graph.push("the figure asked for is missing or has no values: say in your reply that it is not finished"); // sent back twice already
  // The figure is on the screen since an earlier call, or in this one: a stray dot counted for it, and working alone was done (macOS, 2026-12-27).
  const lacks = look?.grid ? figureMissing(args.items, state?.said) : "";
  const silent = look?.grid ? workingMissing(args.items, state?.said, true) : ""; // and its working, the same way
  if (state) state.figure = !lacks || (!!state.figure && args.clear !== true), state.working = !silent || (!!state.working && args.clear !== true);
  // Sent back once and still without the value asked for, or against its own numbers: drawn, and not done (macOS, 2026-12-27).
  const still = mem.refused > 0 && look?.grid ? (state && ((!state.figure && lacks) || (!state.working && silent))) || resultMissing(args.items, words, state?.said) || figureFault(args.items) || gravityFault(args.items, words) || foreignWorking(args.items, words, state?.said) : "";
  if (still) graph.push(`still not right: ${still}`);
  // The words named were not found, and the mark came back with a spot only: it went under another sentence and the run said
  // done (Windows, 2560 px wide, 2026-12-28). It is drawn, and the run ends as not finished (mark-run.js SERIOUS).
  if (state?.unfound?.length) marks.items.forEach((it, i) => { if (ROUGH.includes(it?.type) && it.on !== "axes" && !marks.snapped.includes(i) && !(it.text && words && findText(words, it.text).length)) graph.push(`item ${i + 1} (${it.type}): the printed words named were not found on the screen, so it may be in the wrong place`); });
  const snap = snapItems(args.items, words, { toItem: (v) => v * kx, toItemY: (v) => v * ky, fromItem: (v) => v / kx, fromItemY: (v) => v / ky, toSize, grid: look?.grid, window: look?.windowImg });
  // A circled choice gets its letter in the question's empty brackets when the planner left them empty (snap-bracket.js).
  if (look) snap.items = letterForCircles(snap.items, words ? readingOrder(words.filter((l) => l.tokens?.length)) : null, look.grid, { toItem: (v) => v * kx, toItemY: (v) => v * ky, fromItem: (v) => v / kx, fromItemY: (v) => v / ky, toSize });
  // A window that does not hold what the planner aimed at is not its page: no rule keeps to it (window-trust.js).
  const sx = look ? look.display.width / look.image.width : 1;
  const trusted = look ? windowHolds(look, snap.items, { toItem: (v) => ((v - look.display.x) / sx) * kx, toItemY: (v) => ((v - look.display.y) / sx) * ky }) : null;
  const lk = trusted === false ? withoutWindow(look) : look;
  // Answers that name their question may leave x, y out: they go to that question's blank (place-question.js).
  // Answers that are a form of the word printed after a blank, "(water)", go to that blank (place-cue.js).
  const blanks0 = look ? pageRules(look, withoutPrintedStrokes(blanksOf(lk), words, lk)) : [], toI = { toItem: (v) => ((v - look.display.x) / sx) * kx, toItemY: (v) => ((v - look.display.y) / sx) * ky, fromItem: (v) => look.display.x + (v / kx) * sx, fromItemY: (v) => look.display.y + (v / ky) * sx };
  const placed0 = look ? placeByCue(placeByQuestion(workedAnswers(snap.items, words, blanks0, lk, toI), words, blanks0, lk, toI), words, blanks0, lk, toI) : snap.items;
  const { snapped } = snap;
  // Working and figures given as data are laid out first; the rest of the drawing keeps off their place (lay-out.js).
  const laid = layOut(placed0, { look: lk, sp, words, rules: blanks0 });
  if (laid?.error) return refuse({ error: `error: nothing was drawn: ${laid.error}` });
  if (laid?.miss) graph.push(`still not right: ${laid.miss.join("; ")}`); // a curve off its own formula is never called drawn
  const page = laid ? taken(look, [laid.box]) : look;
  // Figures keep their proportions on a grid that is wider than it is tall (figure.js).
  const { items, figures } = uniformFigures(besideMarks(laid?.items ?? placed0, look), sp);
  const { paths, texts, warnings, boxes } = buildBoard(items, sp, { bg: (x, y) => bgAt(look, x, y) });
  const px = look ? look.display.width / look.image.width : 1, shown = (o) => ({ x: look.display.x + o.x * px, y: look.display.y + o.y * px, w: o.w * px, h: o.h * px });
  const onScreen = (b) => ({ x: sp.ox + b.x * sp.nx * sp.s, y: sp.oy + b.y * sp.ny * sp.s, w: b.w * sp.nx * sp.s, h: b.h * sp.ny * sp.s });
  // asked: where the planner wanted it, before any rule moves it. about: the words it is about.
  for (const t of texts) if (items[t.item]?.note) Object.assign(t, { note: true, asked: bounds(textCorners(t)) }, items[t.item].about && { about: onScreen(items[t.item].about) }, items[t.item].off && { off: shown(items[t.item].off) });
  dropOwnFrames(look?.own, paths, items); // no fix call for it: the rest of the drawing stands
  if (!paths.length && !texts.length && !laid) return refuse({ error: `error: nothing to draw${warnings.length ? `: ${warnings.join("; ")}` : ""}` });
  // Part of a drawing is never shown as the whole: the first call with an item that cannot be drawn goes back.
  if (warnings.length && !(mem.refused > 0)) { mem.refused = 1; return refuse({ error: `error: nothing was drawn: ${warnings.join("; ")}. Correct them and send every item again in one call.` }); }
  // Fixes before anything shows (place.js): underlines under their print, text off the print.
  snapUnderlines(look, paths);
  // Answers on their blank or in their brackets are where they belong: no later rule moves them (t.seated).
  for (const t of texts) if (items[t.item]?.fixed) t.seated = true;
  // A caption written on axes ("y = x + 1 (x ≠ 1)") makes way for their strokes as a label does (it sat on the axis,
  // 2026-12-24).
  for (const t of texts) if (items[t.item]?.type === "text" && items[t.item]?.on === "axes") t.label = true;
  if (look) seatOnBlanks(lk, texts, boxes, items, words);
  const fit = look ? fitToAreas(page, texts, boxes) : { fitted: [], over: [] };
  const moved = look ? [...nudgeTexts(page, texts, boxes), ...relocateTexts(page, texts, boxes)] : [];
  separateLabels(texts);
  // Figures off the working they run into, then each label off strokes, points and other text (labels.js).
  const groups = [...figures.map((f) => f.items), ...axesGroups(items)];
  const area = look ? areaOf(lk) : null, fits = fitsOn(page);
  const inFigure = new Set(groups.flatMap((g) => [...g]));
  const cut = dropCutAnswers(texts, items, area), stray = look ? dropStrayAnswers(texts, items, inFigure) : [];
  for (const q of cutQuestions(words, lk, items, texts, area)) if (!cut.includes(q)) cut.push(q);
  for (let k = boxes.length - 1; k >= 0; k--) if (cut.includes(String(items[boxes[k].item]?.q)) && !texts.some((t) => t.item === boxes[k].item)) boxes.splice(k, 1);
  // Everything back inside the window first (keep-in.js), then figures and labels make way for each other there.
  const cleared = [...keepInArea(paths, texts, groups, area), ...clearFigures(paths, texts, groups, { area, fits }), ...clearLabels(paths, texts, { area, fits, axes: new Set(axesGroups(items).map((g) => Math.min(...g))), only: (t) => t.label === true || inFigure.has(t.item) })];
  for (const i of new Set(cleared)) refreshBox(boxes, i, paths, texts);
  for (const i of offOwnWindows(look?.own, texts)) refreshBox(boxes, i, paths, texts);
  // Words still without a free place, or drawn over the page: broken into lines beside what they explain (place-note.js).
  // A note moved off the print above went to the nearest free spot, right of the title (macOS, 2026-12-26): it is placed by its mark.
  const rows = words ? lineBoxes(words, look).map((b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 })) : null;
  const notesLaid = layNotes(page, texts, boxes, paths, items, { over: [...fit.over, ...moved.filter((n) => items[n - 1]?.note)], area, print: rows });
  // A note left under another window over the page is not seen: never called written (place-note.js; macOS, 2026-12-28).
  // Or moved far off, to the only free strip such a window leaves (more than 240 points from where it was asked).
  for (const t of texts) { const a = t.asked, under = a && (look?.over ?? []).some(([x0, y0, x1, y1]) => a.x < x1 && a.x + a.w > x0 && a.y < y1 && a.y + a.h > y0); if (under && (notesLaid.stuck.includes(t.item + 1) || Math.hypot(t.x - a.x, t.y - a.y) > 240 * (look.dpi ?? 1))) graph.push(`item ${t.item + 1} (text) was not written: another window lies over its place by the mark`); }
  moved.push(...notesLaid.placed);
  if (look && !paths.length) paths.push(...tieNotes(texts, items, onScreen, sp.dpi));
  for (const i of readableSize(page, texts, area)) refreshBox(boxes, i, paths, texts);
  if (look) tailsOffNotes(paths, texts, items, (t) => bounds(textCorners(t)), look.dpi, inFigure);
  if (laid) { paths.push(...laid.paths); texts.push(...laid.texts); for (const p of laid.paths) inFigure.add(p.item); }
  const { casings, plates } = makeLegible(look, paths, texts, { figure: inFigure, print: rows }); // last: only now is the page under each mark known
  if (laid?.plate) casings.unshift({ pts: plate(laid.plate, 10), color: laid.plate.color, fillColor: laid.plate.color, width: 1, fill: true, closed: true, item: laid.items.length });
  const all = bounds([...paths.flatMap((p) => p.pts), ...texts.flatMap(textCorners)]);
  const lw = lk?.window, anchor = lw ? { id: lw.id, pid: lw.pid, x: lw.x, y: lw.y, width: lw.width, height: lw.height } : null;
  // The page's printed lines inside the window, [x0, y0, x1, y1]: the result card keeps off them as well as off the
  // writing (the window itself filled the screen, so avoiding it left the card on question 1, Windows v18, 2026-12-25).
  const print = words?.length && area ? lineBoxes(words, lk).filter((b) => b.x0 >= area.x0 && b.x1 <= area.x1 && b.y0 >= area.y0 && b.y1 <= area.y1).map((b) => [b.x0, b.y0, b.x1, b.y1].map(Math.round)) : [];
  const board = { id: randomUUID().slice(0, 8), paths: [...casings, ...paths, ...plates], texts, ...(anchor && { anchor }), ...(print.length && { print }) };
  // A call that writes the same words again (a fix sent without clear) replaces the board instead of doubling it.
  const said = new Set(texts.flatMap((t) => t.lines));
  const again = look?.lastWords ? [...said].filter((w) => look.lastWords.has(w)).length : 0;
  const replace = args.clear === true || (said.size > 0 && again >= Math.max(1, said.size / 2));
  if (look) look.lastWords = said;
  emit({ type: "mark", shape: "board", x: Math.round(all.x + all.w / 2), y: Math.round(all.y + all.h / 2), ...(replace && { clear: true }), board });
  const placed = look ? placementWarnings(page, boxes, texts) : [];
  for (const n of hiddenMarks(look, paths, texts, items)) if (!graph.some((g) => g.startsWith(n.split(" (")[0] + " "))) graph.push(n); graph.push(...offPageNotes(look, paths, texts, items), ...uprightUnderlines(paths, items, state?.said, look?.dpi)); // under a window (hidden-marks.js), off the page or upright (off-page.js)
  const notes = [...graph, ...aimed.notes, ...warnings, ...placed, ...selfOverlaps(boxes, paths, texts), ...fit.over.filter((n) => !notesLaid.placed.includes(n) && !clearLabel(page, texts, boxes, n - 1)).map((n) => `item ${n} (text) runs out of its empty area onto the page: break its long lines`)];
  // One fix call per look: after it, what is left is reported, not asked for again (each call costs a model turn).
  // The run counts its own: a look an earlier run used up its fix on no longer lets a covered text pass.
  const mine = state ?? look, ask = notes.length > 0 && !(mine?.fixes > 0);
  if (ask && mine) mine.fixes = 1;
  noteShown(state, look, board, !replace);
  if (state) state.back = null, state.last = { drawn: true, count: given?.length ?? 0, texts: texts.length, left: [...notes, ...(cut.length || stray.length ? ["an answer was not written"] : [])], look };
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

// A text without a place starts at the right end of the mark it explains, or in the window's middle; layNotes seats it.
function besideMarks(items, look) {
  if (!items.some((it) => it?.free && !(fin(it.x) && fin(it.y)))) return items;
  const kx = look?.norm ? 1000 / look.image.width : 1, ky = look?.norm ? 1000 / look.image.height : 1, w = look?.windowImg ?? { x: 0, y: 0, w: look?.image.width ?? 800, h: look?.image.height ?? 600 };
  return items.map((it) => {
    if (!it?.free || (fin(it.x) && fin(it.y))) return it;
    const m = items[it.beside], pts = m ? [m.from, m.to, ...(m.points ?? []), ...(fin(m.x) && fin(m.y) ? [[m.x + (m.w ?? m.rx ?? m.r ?? 0), m.y]] : [])].filter((p) => Array.isArray(p) && p.every(fin)) : [];
    const at = pts.length ? [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))] : [(w.x + w.w / 2) * kx, (w.y + w.h / 2) * ky];
    return { ...it, x: at[0], y: at[1] };
  });
}

// A drawing without a fault is on the screen, and the call that would only replace it is sent back: it stays, and so does what
// is known of it. More items than it has may be a part still missing.
const ROUGH = ["underline", "rect", "arrow", "circle", "line"];
const goodNow = (last, given, args) => !!last?.drawn && !last.left.length && args.clear === true && given?.length > 0 && given.length <= last.count;

// A figure's label past the edge of an empty area, with nothing printed under it, is on no page ("y = x²" beside its curve, macOS, 2026-12-27).
function clearLabel(page, texts, boxes, item) {
  const t = texts.find((q) => q.item === item), b = boxes.find((q) => q.item === item && q.kind === "text");
  return !!t?.label && !!b && printShare(page, b, t) === 0;
}

/** clear only: wipe the board. */
export function boardClear(emit) {
  forgetLook();
  emit(CLEAR_EVENT);
  return "ok: the writing on the screen is cleared.";
}

/** markScreen's board branch, or null when the call is a classic mark (ring, shape, strokes). */
export async function boardCall(args, emit, { os, norm = false, take, picture, state } = {}) {
  // look: true with items is a drawing: the planner meant to draw, and a look alone drew nothing while the run said
  // the graph was drawn (Windows voice, 2026-12-25).
  if (args.look === true && !(Array.isArray(args.items) && args.items.length)) return boardLook({ norm, take });
  if (Array.isArray(args.items)) return await boardItems(args, emit, { os, norm, take, picture, state });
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
  const fits = (b, was) => {
    const bg = lum((was.x0 + was.x1) / 2, (was.y0 + was.y1) / 2);
    const spots = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1], [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]];
    return spots.every(([x, y]) => Math.abs(lum(x, y) - bg) < 60) && inkShare(look, box(b)) <= Math.max(0.05, inkShare(look, box(was)) + 0.02);
  };
  // Working is long: the few words of a printed line under one of its rows are little of its whole box (macOS, 2026-12-26).
  const share = (t) => printShare(look, bounds(textCorners(t)), t);
  return Object.assign(fits, { covers: (t, was) => share(t) > Math.max(0.1, share(was)) });
}
