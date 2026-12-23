// A built-in run on a board request ("做这张试卷", "讲一下第12题", "solve this page", board-words.js) starts with a look
// of the screen (look.js), sent with the instruction: the planner reads the page and writes on it in its first
// turn, one model turn fewer than calling mark_screen look itself. The run's context remembers the coordinate
// space its planner answers in (norm: the hosted 0-1000 models), which mark_screen's items then use.
import { boardLook } from "./board-mark.js";
import { wantsBoard } from "./board-words.js";
import { imageSize } from "../vision/grounding.js";

export const BOARD_NOTE = `

Writing on the user's screen (a page to solve, a question to explain, working or a figure to draw): the screen is the picture after the request; its text says the coordinate space and the empty areas.
- Read the page and work every answer out carefully before drawing; check each against the question.
- Then call mark_screen once with all items. Circle the chosen option (circle, green, with text: its letter as printed, e.g. "C"); circle or underline words with text set to those words; write each short answer just right of its blank or in the margin on the same line (text, blue on a light page); write longer working as a text block of several lines in an empty area beside the page (white or yellow on a dark area), each step on its own short line (about 24 characters, so it fits the area); draw a figure (axes, line, point, polygon, arc with angle labels) in an empty area next to its working.
- Never cover printed text. Match the page's letter size (size about the height of its printed letters). Use few colours: one for answers, one for working, one for highlights.
- After the call, answer in one short sentence; do not repeat the answers or look again.`;

/** Before the first turn: a look of the screen goes into the thread with the instruction, when the words ask for the board. */
export async function boardFirst(run) {
  if (!wantsBoard(run.saidMessages())) return;
  const norm = !!run.shots?.norm;
  run.context = { ...run.context, board: { norm } };
  run.status?.("planning", "looking at the screen");
  const r = await boardLook({ norm });
  const content = r.image
    ? [{ type: "image_url", image_url: { url: `data:${imageSize(r.image)?.mime ?? "image/jpeg"};base64,${r.image.toString("base64")}` } }, { type: "text", text: r.text.replace(/^ok: /, "") }]
    : r.text;
  run.thread.push({ role: "user", content }, { kind: "screenshot", run: run.id });
}
