// Where a planner's board items really go (docs/screen-board.md), before anything is built: one form for every item
// (tidy-items.js), the picture their coordinates were read from (picture.js), and what moved since (motion.js). Then
// boxes, lines and arrows go onto the print they mean (snap-marks.js). What cannot be placed is sent back to the
// planner with a new picture and nothing drawn, once per run or look: half a drawing reads as a finished one.
import { graphBox } from "./board-axes.js";
import { inkShare } from "./check.js";
import { isData } from "./data-items.js";
import { latestLook, lookImage, platformLook, readLook } from "./look.js";
import { fromWindow, follow, outside, tailsIn, shows } from "./picture.js";
import { withoutOwnInk } from "./own-ink.js";
import { ANSWERS } from "./quoted.js";
import { tidyItems } from "./tidy-items.js";

const fin = Number.isFinite;
const mark = (it) => it?.type != null && it.type !== "text" && !isData(it); // data has no place of the planner's
const placed = (it) => (fin(it?.x) && fin(it?.y)) || (Array.isArray(it?.from) && Array.isArray(it?.to)) || Array.isArray(it?.points);
const bare = (it) => { const { x, y, from, to, points, ...rest } = it; return rest; };
const names = (list, items) => list.map((i) => `item ${i + 1} (${items[i]?.type ?? "text"})`).join(", ");

// A graph asked for on its own, in the free part of the window: where it goes need not be read from the screen.
function free(items, look) {
  const b = look.grid && graphBox(items, look), w = look.windowImg ?? { x: 0, y: 0, w: look.image.width, h: look.image.height }, s = look.display.width / look.image.width;
  return !!b && b.x >= w.x && b.y >= w.y + 60 && b.x + b.w <= w.x + w.w && b.y + b.h <= w.y + w.h && inkShare(look, { x: look.display.x + b.x * s, y: look.display.y + b.y * s, w: b.w * s, h: b.h * s }) < 0.01;
}

const REDO = "Nothing was drawn. The picture that follows is the user's screen now: call mark_screen again with every item, its coordinates in this picture; " +
  "for a mark on printed words give text (the words exactly as printed) and leave its coordinates out.";

/**
 * Returns {items, look, notes} to draw, or {error, image} to send back. picture: what the run's coordinates refer to
 * (picture.js), null for a run that has seen none, undefined for a caller without a run (the latest look). state:
 * {refused} of the run; without one, the look keeps it.
 */
export async function aim(args, { picture, norm = false, take = platformLook(), state = null } = {}) {
  const { items, problems } = tidyItems(args, { said: state?.said, again: state?.refused > 0 });
  let base = picture === undefined ? latestLook() : picture?.kind === "look" ? picture.look : await Promise.resolve(picture?.look).catch(() => null);
  const mem = state ?? base ?? {};
  if (problems.length && !(mem.refused > 0)) {
    mem.refused = 1;
    return { error: `error: nothing was drawn: ${problems.join("; ")}. Correct them and send every item again in one call.` };
  }
  const notes = [...problems];
  const window = picture?.kind === "window" ? picture : null;
  const now = await readLook({ norm: base?.norm ?? norm, take, ...(window ? { frame: window.frame } : base?.frame && { frame: base.frame }) }).then((r) => r.look, () => null);
  if (now) now.frame = window?.frame ?? base?.frame ?? null;
  for (const l of [base, now]) withoutOwnInk(l, state?.shown); // what this run drew itself is no print
  // The new picture is read in the planner's own space, also after a window's picture whose look was in pixels.
  const back = async (why) => { mem.refused = (mem.refused ?? 0) + 1; now.norm = base?.norm || norm; return { error: `error: ${why} ${REDO}${now.norm ? " Coordinates are on a 0-1000 grid of its width and height." : ""}`, image: await lookImage(now), look: now }; };
  if (base && window && !shows(base, window.frame)) base = null;
  let look = base ?? now, list = items;

  if (picture === null) {
    // No picture in this run: its coordinates are guesses or an earlier run's. Marks that name printed words are found by them.
    if (!now) return { items, look: null, notes };
    // Answers to questions nobody has read were made up, four of them for five questions, and set on the blanks (Mac, 2026-12-26).
    if (!(mem.refused > 0) && items.some((it) => !mark(it) && it?.on !== "axes" && (it?.q != null || ANSWERS.test(state?.said ?? "")))) return back("you have not seen the screen in this request, so these answers are to questions you have not read.");
    now.norm ||= norm;
    if (items.some((it) => mark(it) && !it.text) && !(mem.refused > 0) && !free(items, now)) return back("you have not seen the screen in this request, so these coordinates are guesses.");
    look = now;
    list = items.map((it) => (mark(it) ? (it.text ? bare(it) : it) : { ...bare(it), free: true }));
  } else if (window && look) {
    if (now && !now.window && !(mem.refused > 0)) return back(`the window of ${window.app} is not on screen where you saw it, so a mark would land on something else.`);
    list = fromWindow(items, window, look);
  }
  if (base && now && base !== now) {
    const f = follow(list, base, now), lost = f.lost.filter((i) => mark(list[i]) && !list[i].text);
    if (lost.length && !(mem.refused > 0)) return back(`the screen changed since you saw it: ${names(lost, list)} would be in the wrong place.`);
    if (lost.length) notes.push(`${names(lost, list)} may be in the wrong place: the screen changed again`);
    // Unchanged: the first look stays, its words are read already and it shows none of our own drawing.
    if (f.moved || f.lost.length) {
      look = now;
      list = f.items.map((it, i) => (!f.lost.includes(i) ? it : mark(it) ? (it.text ? bare(it) : it) : { ...bare(it), free: true }));
    }
  }
  if (look) {
    list = tailsIn(list, look);
    const off = outside(list, look), lone = off.filter((i) => mark(list[i]) && !list[i].text);
    if (lone.length && now && !(mem.refused > 0)) return back(`${names(lone, list)} would be off the screen.`);
    if (lone.length) notes.push(`${names(lone, list)} is off the screen and was left out`);
    list = list.map((it, i) => (!off.includes(i) ? it : mark(it) ? (it.text ? bare(it) : { type: it.type, gone: true }) : { ...bare(it), free: true }));
  }
  // A text without a place goes where there is room, next to the mark it explains; one with q finds its blank.
  const first = list.findIndex((it) => mark(it) && !it.gone);
  list = list.map((it) => (mark(it) || it.on === "axes" || it.q != null || placed(it) ? it : { ...it, free: true, beside: it.beside ?? (first >= 0 ? first : undefined) }));
  return { items: list, look, notes, refused: mem.refused ?? 0, back: now ? back : null };
}
