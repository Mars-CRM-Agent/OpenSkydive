// What a planner's second call leaves out (docs/screen-board.md). A drawing sent back for one of its items came again
// with that item put right and without the working: the figure stood alone, and the run said the working was written
// (macOS, 2026-12-27).
import { mathText } from "./mathtext.js";

const working = (it) => it && typeof it === "object" && typeof it.text === "string" && mathText(it.text).replace(/\\n/g, "\n").trim().split(/\n+/).length >= 3;

/** The items of a call after a refused one, with the working of the first when they hold none. A drawing sent back for want of room keeps what it left out. */
export function keepWorking(items, sent) {
  if (!Array.isArray(items) || !Array.isArray(sent?.items) || /no room/.test(sent.why ?? "") || items.some(working)) return items;
  return [...items, ...structuredClone(sent.items.filter(working))];
}
