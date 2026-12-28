// A built-in run on a board request ("做这张试卷", "讲一下第12题", "solve this page", board-words.js) starts with a look
// of the screen (look.js), sent with the instruction: the planner reads the page and writes on it in its first
// turn, one model turn fewer than calling mark_screen look itself. The run's context remembers the coordinate
// space its planner answers in (norm: mark-state.js gridOf), which mark_screen's items then use.
import { boardLook } from "./board-mark.js";
import { CLEAR_EVENT } from "./board-clear.js";
import { wantsBoard } from "./board-words.js";
import { imageSize } from "../vision/grounding.js";
import { gridOf, noteLook } from "./mark-state.js";
import { fixesMark, MARK_FIRST, marksPage } from "./page-mark.js";

export const BOARD_NOTE = `

Writing on the user's screen (a page to solve, a question to explain, working or a figure to draw): the screen is the picture after the request; its text says the coordinate space and the empty areas.
- Read the page and work every answer out carefully before drawing; check each against the question.
- Then call mark_screen once with all items. Circle the chosen option (circle, green, with text: its label as printed, e.g. "C.", and x, y at that label); circle or underline words with text set to those words; write each short answer on its blank, over the underline (text, blue on a light page, with q: its question number as printed; never in the margin, the reader looks for it at the blank); write longer working as a text block of several lines in an empty area beside the page (white or yellow on a dark area), each step on its own short line (about 24 characters, so it fits the area); draw a geometry figure (line, point, polygon, arc with angle labels) in an empty area next to its working. Working ends with every result the question asks for, with its unit.
- A graph of quantities or of a function (v-t, x-t, temperature, y = x^2) is one graph item: its points in the values of the quantities, the axis names and units; a point at every corner of the line, or every 0.2 or so of a curve. Places along a path, a number line, a motion sketch or a timeline is one track item: a stop with its value for every place that matters, and a span for every stretch asked about. The program picks the place, the scale, the numbers and the layout of the working beside them: never draw axes, scale marks, dots or arrows of a graph or track yourself, and give the working no coordinates.
- A formula or a graph asked for on its own (nothing on the page to solve): put it in the largest empty area of the screen. A formula is one text item written in LaTeX (x = \\frac{-b \\pm \\sqrt{b^{2} - 4ac}}{2a}, E = mc^{2}), never strokes or letters drawn as lines; a function is one graph item whose points are worked out from the formula (y = x^2: [[-2.8, 7.84], [-2.6, 6.76], ... every 0.2 or so ..., [2.8, 7.84]]) with label its formula. Never compute curve points in screen pixels. Never open, observe or screenshot an app for it.
- Never cover printed text. Match the page's letter size (size about the height of its printed letters). Use few colours: one for answers, one for working, one for highlights.
- After the call, answer in one short sentence; do not repeat the answers or look again.
- Every request draws anew: writing from earlier requests is gone unless you see it in this request's picture (it is cleared when the page scrolls or moves, or by the user). Never say it is drawn unless you called mark_screen with items in this request.`;

/**
 * Before the first turn: a look of the screen goes into the thread with the instruction, when the words ask for the
 * board, or for a mark on something the page shows (page-mark.js). Such a mark leaves earlier ones where they are.
 */
export async function boardFirst(run) {
  const board = wantsBoard(run.saidMessages()), said = run.saidMessages().at(-1)?.content;
  if (!board && (run.context?.point?.batch || run.context?.screenDraw || !(marksPage(said) || (run.context?.marked && fixesMark(said))))) return;
  const norm = gridOf(run);
  run.context = { ...run.context, board: { norm } };
  if (board) guardDrawn(run);
  run.status?.("planning", "looking at the screen");
  // A new request starts on a clean screen: earlier writing goes first, so the look never shows it as part of the page.
  if (board) {
    run.emit?.(CLEAR_EVENT);
    await new Promise((done) => setTimeout(done, run.clearMs ?? 250));
  }
  const r = await boardLook({ norm, ...(run.take && { take: run.take }) });
  if (r.image) noteLook(run);
  const content = r.image
    ? [{ type: "image_url", image_url: { url: `data:${imageSize(r.image)?.mime ?? "image/jpeg"};base64,${r.image.toString("base64")}` } }, { type: "text", text: r.text.replace(/^ok: /, "") }]
    : r.text;
  // A repeated request ("再说一次" after the page scrolled) must draw again, not answer from the last run's words.
  if (!board && Array.isArray(content)) content[1].text += MARK_FIRST;
  else if (Array.isArray(content)) content[1].text += " This is a new request: draw everything it needs now; anything drawn before is gone unless it shows in this picture.";
  run.thread.push({ role: "user", content }, { kind: "screenshot", run: run.id });
}

/**
 * A board request must draw in its own run: a planner that saw its last answer on the thread ("已画在屏幕上") may
 * answer the same request again without drawing, after the board was cleared (2 of 21 live takes on 2026-12-23). The
 * first answer of such a run with nothing drawn goes back once, before the run's own answer check (verify.js).
 */
export function guardDrawn(run) {
  const emit = run.emit;
  run.emit = (e) => { if (e?.type === "mark" && e.board) run.boardDrawn = true; return emit(e); };
  const v = run.verifier, review = v?.review?.bind(v);
  if (!review) return;
  let asked = false;
  v.review = async (...args) => {
    if (!run.boardDrawn && !asked) {
      asked = true;
      return { push: "Nothing is drawn on the screen in this request yet (earlier writing was cleared). Call mark_screen with items now to draw what was asked, then answer." };
    }
    return review(...args);
  };
}
