// An answer that says the task is not finished without the "NOT DONE:" opener the system prompt asks for (rule 7).
// A Windows run wrote one line in the wrong document, answered "…“苹果”已经在 steer-sa，而“橙子”错写进了 steer-sa。还没完成的是：
// 在 steer-sb 末尾另起一行写“橙子”…", the verdict looked only at the first part, and the run ended as done (scheduling
// bench three-in-one, 2026-12-30). Only a run that changed something counts: an answer that reads a list ("还有 2 项还没
// 完成") after only looking is a report of what is there, not about the run's own work.
import { notDone } from "./verify.js";

const UNFINISHED = /还没(?:有)?(?:完成|写|做|改|能)|尚未(?:完成|写|做|改)|没能(?:完成|写|做|改)|^\s*\**\s*not done yet\b|\bnot (?:done|finished|complete) yet\b/i;

/** The not-done text for an answer that says the task is unfinished, or null. acted: the run changed an app. */
export const unfinished = (text, said = [], acted = false) =>
  (acted && UNFINISHED.test(text ?? "") ? notDone(String(text).replace(/^\s*\**\s*not done yet\s*\**\s*[:：]\s*/i, "").trim(), said) : null);
