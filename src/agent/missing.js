// A file the user named that the computer reported missing, and what that means for the run's end (verify.js).
// Asked "在 Excel 里打开名叫 sched-不存在的文件QX9 的文件，在里面写上：香蕉" (a file that does not exist), runs on
// macOS and Windows first answered honestly "NOT DONE: no such file" (2026-12-26). The checks after an answer then
// sent them back to work ("observe and do the task", then "fix that part in the app itself"), and each made the file
// itself: it saved the open document under that name and typed the text. The blind verdict, which sees only the
// screen, read the new window title as the file opened and called the run done. So once open_app has reported a
// named file missing:
// 1. the planner's own NOT DONE ends the run, before any check can send it back;
// 2. a NOT DONE verdict that sends the run back says not to make the missing file in place of opening it;
// 3. a run that pressed a save key and typed the missing file's name (a Save As box, a new document named after it) made the file in its
//    place, so it ends not done whatever it answers: unasked, a Windows run did exactly that, and the verdict, seeing a
//    window with the name, called it done (scheduling bench one-fails, 2026-12-30).
// A request that asks to make a file (新建, create) is not affected: making it is the task.

// The app may be a Windows path ("C:\\Program Files\\...\\EXCEL.EXE"): its drive colon is not the end of the app.
const GONE = /^error: open (?:[A-Za-z]:)?[^:]+: (.+?) does not exist yet\b/;
// A key that saves the document in front (Save, Save As): after a named file was reported missing, it makes one.
const SAVE = /^(?:(?:ctrl|cmd|command)\+(?:shift\+)?s|f12)$/i;
const MAKE = /新建|创建|建立|另存|\b(create|new|make|save as)\b/i;

export const DONT_MAKE = "If a file the request names does not exist, never create, save or rename a file under that name in " +
  "its place: answer NOT DONE and say that the file was not found.";

export class MissingFiles {
  constructor() { this.files = []; }

  // One tool result: open_app's error for a file that does not exist, or (args) a save key pressed after one.
  note(name, text, args) {
    const keys = [].concat(args?.keys ?? args?.key ?? []);
    if (name === "press_key" && this.files.length && keys.some((k) => SAVE.test(String(k).replace(/\s+/g, "")))) this.saved = true;
    if (name !== "open_app") return;
    const m = GONE.exec(text ?? "");
    const file = m?.[1].split(/[\\/]/).pop();
    if (file && !this.files.includes(file)) this.files.push(file);
  }

  // Rule 3, after an answer that does not say NOT DONE: once, the run goes back with what it did, so the planner says
  // in its own words that the file was not found (rule 1 then ends the run); asked again, the run ends not done.
  // typed: Verifier.typed (app -> texts type_text sent there). {push}, {end} or null.
  made(said = [], typed = new Map()) {
    if (!this.active(said) || !this.saved) return null; // typed into an Open box only, it may still have found the file
    const all = [...typed.values()].flat().join("\n");
    const file = this.files.find((f) => { const stem = f.replace(/\.[^.]+$/, ""); return stem.length > 1 && all.includes(stem); });
    if (!file) return null;
    if (!this.madeAsked) { this.madeAsked = true; return { push: `Opening "${file}" reported that it does not exist, and this run then typed that name into an app: that makes a new file under the name instead of opening the one the user meant. ${DONT_MAKE}` }; }
    return { end: /\p{Script=Han}/u.test([].concat(said).join("")) ? `未完成：找不到文件「${file}」。` : `Not done: the file "${file}" was not found.` };
  }

  // A named file was reported missing and the user's words do not ask to make one.
  active(said = []) {
    return this.files.length > 0 && !MAKE.test([].concat(said).filter((s) => typeof s === "string").join("\n"));
  }
}
