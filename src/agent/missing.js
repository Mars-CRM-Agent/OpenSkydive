// A file the user named that the computer reported missing, and what that means for the run's end (verify.js).
// Asked "在 Excel 里打开名叫 sched-不存在的文件QX9 的文件，在里面写上：香蕉" (a file that does not exist), runs on
// macOS and Windows first answered honestly "NOT DONE: no such file" (2026-12-26). The checks after an answer then
// sent them back to work ("observe and do the task", then "fix that part in the app itself"), and each made the file
// itself: it saved the open document under that name and typed the text. The blind verdict, which sees only the
// screen, read the new window title as the file opened and called the run done. So once open_app has reported a
// named file missing:
// 1. the planner's own NOT DONE ends the run, before any check can send it back;
// 2. a NOT DONE verdict that sends the run back says not to make the missing file in place of opening it.
// A request that asks to make a file (新建, create) is not affected: making it is the task.

const GONE = /^error: open [^:]+: (.+?) does not exist yet\b/;
const MAKE = /新建|创建|建立|另存|\b(create|new|make|save as)\b/i;

export const DONT_MAKE = "If a file the request names does not exist, never create, save or rename a file under that name in " +
  "its place: answer NOT DONE and say that the file was not found.";

export class MissingFiles {
  constructor() { this.files = []; }

  // One tool result: open_app's error for a file that does not exist.
  note(name, text) {
    if (name !== "open_app") return;
    const m = GONE.exec(text ?? "");
    const file = m?.[1].split(/[\\/]/).pop();
    if (file && !this.files.includes(file)) this.files.push(file);
  }

  // A named file was reported missing and the user's words do not ask to make one.
  active(said = []) {
    return this.files.length > 0 && !MAKE.test([].concat(said).filter((s) => typeof s === "string").join("\n"));
  }
}
