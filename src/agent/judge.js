// The verdict request (see verify.js). The judge is blind to the run: it sees the user's request and,
// for each app the run changed, that app's first and newest state (accessibility text and screenshot)
// as the run read them. It never sees the planner's tool calls or claims: with them in view, a model
// that typed "Call the dentist tomorrow at 9 AM" into a title read its own words as a due date set,
// and one that inserted a second chart beside the first read "a bar chart now exists" as the first
// one changed. It lists each part of the request, says where the newest state shows it, and ends
// with one line: DONE or NOT DONE: <part>.
// Instructions sent while the run worked are numbered in order, and the steps that leave no trace (a scroll, a
// drawing on the screen and its clearing) come as code reads them from the results (ledger.js, rules 8-10): never
// the planner's words, and never a click or typed text, which stay judged from the states. Line breaks, which the
// accessibility text shows as spaces, are judged from the screenshot (rule 11);
// work in another document than the one named is not done (rule 12). Earlier lines a changed text no longer holds as
// lines of their own come stated by code (line-hints.js, rule 13).
import { compactState } from "./compact-state.js";
import { imageSize } from "../vision/grounding.js";
import { fieldHints } from "./judge-hints.js";
import { lineHints } from "./line-hints.js";

const STATE_CHARS = 12000; // per state; a long document tree is cut, its head is what the window shows

export const JUDGE_SYSTEM = [
  "You check whether a computer task was done. You see the user's request and, for each app that was changed, its state",
  "before the work (when it was read) and now: the accessibility tree as text and a screenshot. You do not see what was",
  "done or said; judge only from the states.",
  "First list each part of the request: the object to make or change, and every name, value, date, time, text, content,",
  "setting and place it asks for. For each part, quote where the NOW state shows it, or write \"missing\". Rules:",
  "1. A value must be in its own place. A date or time written inside a title, name or text field is not a date or time set;",
  "   a title must hold only the name the request gives.",
  "2. Changing an existing object means that object itself shows the change. A new object added while the original is",
  "   still there unchanged is wrong, unless the request asks to add one.",
  "3. Content is what the app displays. In an app that edits source, the source text is the content. In an app that shows",
  "   the result (a browser showing a page, a viewer), markup or code shown as literal characters (tags visible as text) is",
  "   wrong; an empty document or page is missing.",
  "4. A part the screen cannot show at all (a file saved to disk, keys pressed some number of times, something sent) counts",
  "   as shown when a visible sign confirms it (a window title naming the file, a changed counter or score), or when nothing",
  "   on screen contradicts it. Never call such a part missing only because it leaves no trace.",
  "5. Content copied from a source the request names (a file, document, page or app) must match that source's state value",
  "   for value, in the same arrangement: a table keeps each row in one row and each column in one column, so a header",
  "   row shifted against its data rows is wrong. When no state of that source is shown, the copy cannot be checked:",
  "   NOT DONE: the source was never read.",
  "6. An option offered is not an option applied. A menu item, list entry, thumbnail or button named after a value (a type,",
  "   style or setting) shows only that it can be chosen: the object itself must show the value, or the control must be",
  "   selected or checked. An Open, Save or other dialog still on screen means that step has not happened yet.",
  "7. A request to delete, remove or clean up the items that meet a condition (duplicates, blank or blurry ones) is not",
  "   done while the NOW screenshot still shows an item that meets it: look at the pictures yourself, and count pictures",
  "   that look the same as duplicates even when their names, dates or sizes differ. With nothing removed, it is done only",
  "   when a NOW screenshot of all the items shows none that meets it. A view that shows one item at a time (a photo",
  "   viewer) cannot show every item: judge what it shows, never call the part missing only because other items are off screen.",
  "8. Instructions given one after another are one task in that order: a later one that corrects, replaces or undoes an",
  "   earlier one wins, and the earlier part then counts as replaced, never as missing (\"circle it\", then \"clear everything",
  "   on the screen\": no drawings should remain). An instruction listed as already checked done is not judged again.",
  "9. A step that leaves no lasting trace (a scroll, a mark shown for a few seconds, drawings a later instruction cleared)",
  "   counts as done when the steps read by code show it ran after its instruction: never call it missing from the NOW screen.",
  "10. Circling, marking, drawing or clearing on the screen is OpenSkydive's own overlay, which app screenshots never show:",
  "   judge it only from the drawings read by code. Clearing \"the information\" or \"everything\" on the screen after such",
  "   drawings means those drawings, unless the words name the app's own content (a message, a file, a document).",
  "11. The accessibility text shows a line break inside a value as ¶: \"一二三 ¶ 四五六\" is two lines. Some apps still show a",
  "   break as a space (\"一二三 四五六\" may be two lines), so where a value has no ¶, judge new lines, paragraphs and line",
  "   order only from the NOW screenshot; with neither, never call a line break missing.",
  "12. A request that names the document, file, note or chat to work in is done only in that one: the NOW state must show",
  "   it is the one changed (a window title, tab or selected list item that carries the name, or its own content). The same",
  "   content in a new, untitled or other one, with the named one shown elsewhere or nowhere, is wrong: say where it went.",
  "13. Text added to a document goes only where the request puts it (at the end, on a new line, after a word). Every line the",
  "   BEFORE state shows must read the same in NOW unless the request changes it: words joined to the start or end of an",
  "   earlier line (BEFORE \"第一行\", NOW \"橙子第一行\"), an empty line above it, or words no instruction asked for mean the",
  "   text went to the wrong place, even when the asked-for text is also there: NOT DONE, and say where it went.",
  "End with one last line, exactly: DONE if every part is shown, or NOT DONE: <the part that is missing or wrong, and what",
  "the state shows instead>. Keep the words DONE and NOT DONE in English, but write what follows NOT DONE: in the language",
  "of the user's request (a Chinese request gets a Chinese reason): the user reads it.",
].join("\n");

const imagePart = (png) => ({ type: "image_url", image_url: { url: `data:${imageSize(png)?.mime ?? "image/jpeg"};base64,${png.toString("base64")}` } });
// One instruction is quoted as before; several are numbered in order, those checked done earlier marked so (rule 8).
const request = (said, ledger) => (said.length < 2 ? `The user's request:\n${said.map((s) => `"${s}"`).join("\n")}`
  : `The user's instructions, in the order given:\n${said.map((s, i) => `${i + 1}. "${s}"${i < (ledger?.settled ?? 0) ? " (already checked done)" : ""}`).join("\n")}`);
const cut = (raw) => { const s = compactState(raw); return s.length > STATE_CHARS ? `${s.slice(0, STATE_CHARS)}\n[… cut]` : s; };

// The messages of a verdict request. said: the user's words in this run; apps: [{app, before, now}],
// each side {state, image} or undefined.
// ledger (ledger.js), when the run has one: the order of the instructions, the steps read by code, the drawings.
export function judgeMessages(said, apps, ledger = null) {
  const parts = [{ type: "text", text: request(said, ledger) }];
  for (const { app, before, now } of apps) {
    for (const [label, side] of [["BEFORE the work", before], ["NOW", now]]) {
      if (!side || (label !== "NOW" && side === now)) continue;
      parts.push({ type: "text", text: `${app}, ${label}:\n${side.state ? cut(side.state) : "(no accessibility text)"}` });
      if (side.image) parts.push(imagePart(side.image), { type: "text", text: `Screenshot of ${app}, ${label}.` });
    }
  }
  for (const line of ledger?.lines() ?? []) parts.push({ type: "text", text: line });
  const hints = [...fieldHints(said, apps), ...lineHints(apps)];
  if (hints.length) parts.push({ type: "text", text: `Checked by code:\n${hints.join("\n")}` });
  parts.push({ type: "text", text: "List each part of the request on its own line (each name, each date, each time, each value), with where the NOW state shows it, then the last line: DONE or NOT DONE: <what, in the language of the request>." });
  return [{ role: "system", content: JUDGE_SYSTEM }, { role: "user", content: parts }];
}

// The verdict in a judge's reply: {done: true}, {done: false, why}, or null when it gave none.
// The last line that starts with DONE or NOT DONE counts; markdown marks and a "Verdict:" label are ignored.
export function parseVerdict(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.replace(/[*_`#>]/g, "").replace(/^\s*(final\s+)?(verdict|answer|result)\s*:\s*/i, "").trim());
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(NOT\s+DONE|DONE)\b\s*[:.\-–—]?\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    if (/^DONE$/i.test(m[1])) return { done: true };
    return { done: false, why: m[2].trim() || "the screen does not show the result" };
  }
  return null;
}
