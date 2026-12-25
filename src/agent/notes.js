// Task-class notes: a few lines added to the planner's system prompt when the request is of a class
// whose background route is not obvious from the screen. Each note names a class of task (a moment
// in a video, a copy from a source, a new document, an automation), never an app's task, and is added only when the
// request's words fit that class, so other runs read the prompt they always did.
//
// Why each exists (measured 2026-12-18 with Mars-1.8 Ember, low):
// - video: a planner turn takes 1.5-2 s, so a run that played a movie to stop on a short moment
//   clicked play/pause seven times and always overshot. Paused, a background Right/Left steps one
//   frame and the screenshot shows the paused frame, so the moment is reached by stepping.
// - copy: a run typed a made-up table into a spreadsheet without once looking at the PDF it named.
// - new document: a document app launched with no document opened on an Open panel; the run clicked
//   Cancel four times and never made a document, while cmd+n (File > New) makes one.
// - automation: asked for a shortcut that shows a text, runs added a plain Text action (which holds a
//   value and shows nothing), clicked a library action once (which only selects it) and never filled
//   the added action's parameter token; one run never named the shortcut, which the editor then named
//   after its first action, and typed a search without clicking the search field.
import { BOARD_NOTE } from "../point/board-run.js";
import { boardWords } from "../point/board-words.js";

const VIDEO = /视频|影片|电影|帧|画面|\b(video|movie|clip|film|footage|frames?|playhead|timeline|scrub)\b/i;
const COPY = /复制|拷贝|抄|转录|导入|\b(copy|transfer|transcribe|import|extract|paste)\b/i;
const AUTOMATION = /快捷指令|自动化|工作流|(?<!keyboard\s)\bshortcuts?\b(?!\s+keys?\b)|\b(automations?|workflows?|macros?)\b/i;
// Measured 2026-12-21 (Mars-2.0 Flare, low, "打开相册，删除重复的照片"): runs judged a photo grid from its
// accessibility text, whose cells are named by date, and answered "no duplicates"; others selected the
// duplicate and pressed Delete variants that never reached the background app, then gave up.
const LOOKALIKE = /重复|一模一样|(相同|一样|相似|类似|模糊|重影)的?(照片|图片|相片|图像|截图|视频)|\b(duplicates?|duplicated|identical|dedupe|near-duplicates?|look-?alikes?)\b|\b(similar|blurry)\s+(photos?|pictures?|images?|screenshots?)\b/i;
const NEW_DOC = /新建|新的|\bnew\b(?:\s+[\w-]+){0,2}\s+(?:document|doc|sheet|spreadsheet|workbook|presentation|deck|file|page)s?\b|\bblank\b/i;

export const VIDEO_NOTE = `

Finding a moment in a video: if the quicktime tool is available, use quicktime sample_frames to inspect a labeled contact sheet of frames in one call (zoom in with a narrower [start, end] if needed), then quicktime seek to jump straight to the exact timestamp. Otherwise, a turn takes seconds, so never play the video to look for the moment, and never toggle play/pause: the moment passes before you see it.
- Keep it paused (pause it first if it plays). In the background, press_key Right steps one frame forward and Left one frame back; repeat steps several frames in one call (at 30 fps, 30 frames is one second). The paused frame shows on observe's screenshot, with any timecode or frame number it has.
- To find where something first appears, scan forward in jumps no longer than the moment may last: press_key Right with repeat 30 (one second; fewer only when the moment may be shorter), then observe with screenshot; put two or three such jump-and-observe pairs in each turn. When a screenshot shows the moment, step back with press_key Left (repeat, then single frames) and observe, until the frame before it no longer shows it.
- End on the first frame that shows it, with the video paused.`;

export const COPY_NOTE = `

Copying from a source: observe the source the user names (the file's window, with screenshot true) before you write anything, and enter exactly the values it shows. When a window on the [Screen] line already shows that file, observe that app; open the file only when no window shows it, and never guess its path. Never make up or guess content. After entering a table, observe it and check that every row sits in one row, in the source's column order, under its header.`;

export const NEW_DOC_NOTE = `

Making a new document: a document app with no document open may show an Open panel or a template chooser instead. Press cmd+n for a new document (Cancel only closes the panel). In a template chooser, click a blank template's picture on the screenshot, then its Create button, and observe again: work in the new document's window.`;

export const AUTOMATION_NOTE = `

Building an automation (a shortcut, workflow or macro) from a library of actions:
- If the shortcuts tool is available, use shortcuts action "create" directly instead of clicking the Shortcuts UI.
- Name it first: click its name field, press cmd+a, type the name the user asked for and press Return, then observe that the window's title shows that name (until it is named, the editor may name it after its first action).
- Add the action that itself does what the user asked, the one named for that verb (to show something, an action whose name starts with Show; to speak, Speak; to open, Open). A plain value action such as Text only holds a value and does nothing with it: never add it in place of the action asked for. To search the library, click its search field first, type the verb, then observe and read the names it lists before adding.
- In the library a single click only selects an action: add it with click double true, then observe.
- An added action's values are placeholder tokens inside it (a button named for the value, such as Content or Text): click the token, observe, then type_text the value into the text entry it opens.`;

export const LOOKALIKE_NOTE = `

Finding items by how they look (duplicate, identical, similar or blurry photos and pictures):
- The accessibility tree names photo and picture cells by date or file name, never by what they show: judge only from screenshots. Observe with screenshot true, compare every item with every other, and scroll and observe again until you have seen them all. When two look alike, compare their details on the screenshot (or open each) before you decide.
- Keep one picture of each set of duplicates and delete only the extra copies. Never say there are none before a screenshot showed every item.
- To delete one: click it so it is selected, press_key cmd+BackSpace, and if a dialog appears, click its button that confirms the delete (Delete, OK). If the key had no effect (nothing selected for it), open the picture (click double true) so it fills the window, then press the key again: the open picture is the one deleted. Then observe again: the item count must be lower, and the copy you kept must still be there.`;

// The notes for one request: the user's words of this run (instruction and recent user messages).
export function taskNotes(words, { mod = "cmd" } = {}) {
  const text = [].concat(words).filter((w) => typeof w === "string").join("\n");
  let out = "";
  if (boardWords(text)) out += BOARD_NOTE; // writing on the screen (point/board-run.js)
  if (VIDEO.test(text)) out += VIDEO_NOTE;
  if (COPY.test(text)) out += COPY_NOTE;
  if (AUTOMATION.test(text)) out += AUTOMATION_NOTE.replace("cmd+a", `${mod}+a`);
  if (NEW_DOC.test(text)) out += NEW_DOC_NOTE.replace("cmd+n", `${mod}+n`);
  // Windows Photos and Explorer delete a selected item with the Delete key.
  if (LOOKALIKE.test(text)) out += mod === "cmd" ? LOOKALIKE_NOTE : LOOKALIKE_NOTE.replace("press_key cmd+BackSpace", "press_key Delete");
  return out;
}
