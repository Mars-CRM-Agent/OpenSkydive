// A run whose lead app was opened while the user was still speaking (early.js) and that answers "done" without
// a single tool call (#256). "打开访达，进入下载文件夹。" opened Finder early; the run read the early note, took no
// look and answered "访达已经打开并处于“下载”文件夹中。" over a window on the home folder (1 of 9 bench takes,
// 2026-12-25). The checks after an answer did not see it: nothing was changed (verify.js), "进入" is no change
// word (idle.js), and the run itself opened nothing (ACT_FIRST).
// So an answer goes back once when all hold: an app was opened early for this run, the run has called no tool,
// and the words ask for more than opening that app (early.js beyondLead, on the name the user said). A take that
// only opens the app ("打开访达", "open Finder") keeps its first answer: no extra model call.
import { leadApp, beyondLead } from "./early.js";

/** Do the words ask for more than opening the app their lead clause names? */
export function earlyBeyond(text, os = process.platform, app = "") {
  const said = leadApp(text, os)?.said ?? app;
  return beyondLead(text, said);
}

export const EARLY_PUSH = (app) => `You have not done anything in this run. Only "${app}" was opened, while the user was speaking; ` +
  "the rest of the request is not done yet, whatever the app seems to show. Do it now in the app, then observe it with screenshot true " +
  "and answer only from what it shows after your own steps.";

/** The check of one run's answers (Verifier.review): {push} once, or null. */
export class EarlyCheck {
  constructor(early, os = process.platform) { this.early = typeof early === "string" && early.trim() ? early.trim() : null; this.os = os; this.asked = false; }

  // calls: the tool calls the run has made so far; said: the user's words of the run.
  review(calls, said = []) {
    if (!this.early || this.asked || calls > 0) return null;
    if (!earlyBeyond([].concat(said).filter((s) => typeof s === "string").join("\n"), this.os, this.early)) return null;
    this.asked = true;
    return { push: EARLY_PUSH(this.early) };
  }
}
