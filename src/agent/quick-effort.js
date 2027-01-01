// Where the hosted default model thinks less. Its gateway answers reasoning_effort "minimal" without thinking; "none"
// and "low" both think (80 to 300 tokens, Windows test PC, 2027-01-01). Used for the split of a sentence into tasks
// (sched.js): 66 of 66 right at minimal in 1.15 s, against 63 of 66 in 1.66 s at low, whose thinking could use up the
// whole answer budget and leave several tasks as one.
// Not for the planner's first turn: it came about 0.6 s sooner for typed tasks, but 2 of 3 spoken "open Notepad and
// write ..." takes then typed into the text already open instead of looking first and opening a new tab.
import { isCloud } from "../account/index.js";

/** The effort of a short question with a fixed form of answer, or undefined to send the provider's own. */
export const quickEffort = (p) => (isCloud(p?.name) && /\bflare\b/i.test(p.model ?? "") ? "minimal" : undefined);
