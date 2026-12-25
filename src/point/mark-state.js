// What a run of the built-in agent has seen and drawn with mark_screen (mark-run.js, board-run.js): picture, what the
// planner's coordinates refer to (picture.js); refused and fixes, how often a call went back; last, what came of the
// newest call; said, the request; drawn, texts, strokes and board, what is on the screen now.
import { latestLook } from "./look.js";

const states = new WeakMap();
export const markState = (run) => { let s = states.get(run); if (!s) states.set(run, s = { picture: null, refused: 0, fixes: 0, last: null, drawn: 0, texts: 0, strokes: 0 }); return s; };
/** Looks hold a picture each: a finished run lets them go. */
export const dropMarkState = (run) => states.delete(run);
/** The run read a look (boardFirst, or mark_screen look): coordinates are that picture's from now on. */
export const noteLook = (run, look = latestLook()) => { if (look) markState(run).picture = { kind: "look", look }; };
