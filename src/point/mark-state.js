// What a run of the built-in agent has seen and drawn with mark_screen (mark-run.js, board-run.js): picture, what the
// planner's coordinates refer to (picture.js); refused and fixes, how often a call went back; last, what came of the
// newest call; said, the request; wrote, the text items asked for so far; drawn, texts, strokes and board, what is on the screen now.
import { latestLook } from "./look.js";

/**
 * The space a run's planner writes places on a picture in: false (pixels), true (the 0-1000 grid of the hosted models),
 * or "live": a live session's x and y are on that grid whatever it is told, its text sizes are pixels. Told pixels, it
 * boxed a balloon at 562,339 as 351,322, and every such mark was drawn too far left and up (five times of five, 2026-12-25).
 */
export const gridOf = (run) => run.shots?.norm || (run.brain?.grid ? "live" : false);

const states = new WeakMap();
export const markState = (run) => { let s = states.get(run); if (!s) states.set(run, s = { picture: null, refused: 0, fixes: 0, last: null, drawn: 0, texts: 0, strokes: 0 }); return s; };
/** Looks hold a picture each: a finished run lets them go. */
export const dropMarkState = (run) => states.delete(run);
/** The run read a look (boardFirst, or mark_screen look): coordinates are that picture's from now on. */
export const noteLook = (run, look = latestLook()) => { if (look) markState(run).picture = { kind: "look", look }; };
