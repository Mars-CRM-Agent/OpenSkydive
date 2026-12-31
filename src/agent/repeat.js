// The same request sent again in one conversation. A thread keeps every run's messages, so a planner asked
// "打开备忘录，画一个鹈鹕骑自行车" a second time read its own earlier "已画好", looked at the note that earlier run drew
// (or at nothing), and answered "已画好" again: no new drawing, and the run counted as done and kept its credits
// (v0.1.53, 2026-12-24: 6 of 8 repeats in one thread). The words alone say nothing new, so two structural checks,
// both only when the newest earlier run with the same words finished (ok, not stopped) and made content:
//   1. the run's user message carries REPEAT_NOTE: sending it again means doing it again, unless doing it twice
//      would be wrong or pointless;
//   2. an answer without making that content again is sent back once (REPEAT_PUSH); a second such answer ends the
//      run as not done (refunded, refund.js) with the text the apps already use for an unfinished task, unless the
//      planner itself said "NOT DONE:" (it declined to redo it and asked), which ends with its own words.
// "Made content" is by tool, never by the answer's words: draw, type_text, or a native tool call that creates
// something (MAKE_ACTIONS). Clicks and keys may only navigate (one v0.1.53 repeat clicked into the earlier note and
// answered "已画好"), and a setting (dark mode, a volume level) asked again is already in place: such runs are not
// repeats, so "打开深色模式" twice is never sent back. Neither is a retry after a run that failed or was stopped, a
// request whose earlier run made nothing (open an app, a question), or a follow-up in other words ("再大一点").
import { notDone, notDoneClaim } from "./verify.js";

const norm = (t) => String(t ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

/** Do two requests have the same words (case, spaces and punctuation aside)? */
export const sameRequest = (a, b) => !!norm(a) && norm(a) === norm(b);

export const REPEAT_NOTE = "[Asked again: the user sent these same words earlier in this conversation, and an earlier run did it; " +
  "what that run made is already on screen. Sending them again means doing it again now, as new work (a new note, a new drawing, " +
  "a new item), unless doing it twice would be wrong or pointless: sending, posting, paying, buying or deleting again. Then do not " +
  "redo it: answer starting with \"NOT DONE:\", say it was done earlier, and ask whether to do it again. Never say this run did " +
  "something it did not do.]";

export const REPEAT_PUSH = "This run has not done it again yet. The user sent the same request again after an earlier run did it, so what " +
  "the screen shows is that earlier result, not this run's. Do it again now as new work, or, if doing it twice would be wrong or pointless " +
  "(sending, posting, paying, buying or deleting again), answer starting with \"NOT DONE:\", say it was done earlier, and ask whether to do it again.";

// The end text: the apps' own words for an unfinished task (Localizable.strings "This task could not be finished."), no new copy.
const UNFINISHED = { zh: "这次任务没能完成。", en: "This task could not be finished." };
/** That text in the language of the user's words. */
export const unfinished = (said) => (notDone("", said).startsWith("未") ? UNFINISHED.zh : UNFINISHED.en);

// Native tool actions that create something; every other native call reads, or sets a state that is already set when asked again.
const MAKE_ACTIONS = { reminders: ["add"], shortcuts: ["create"], numbers: ["create_table"], pages: ["write_document"], textedit: ["write_document"] };

/** Does a call (tool name, parsed arguments) make content? */
export const makes = (name, args) => name === "draw" || name === "type_text" || !!MAKE_ACTIONS[name]?.includes(args?.action);

/** The runs of one thread: their words, whether they finished, and the content tools they used. */
export class Asked {
  constructor() { this.runs = []; }

  /** Records a finished run: ok (done, not stopped), made (the content tools it used). */
  add(instruction, { ok = false, made = [] } = {}) { if (norm(instruction)) this.runs.push({ instruction, ok: !!ok, made: [...made] }); this.runs = this.runs.slice(-20); }

  /** The newest earlier run with these words, when it finished and made content; else null (a retry or a plain follow-up). */
  repeats(instruction) {
    const last = this.runs.findLast((r) => sameRequest(r.instruction, instruction));
    return last?.ok && last.made.length ? last : null;
  }
}

/** Did a run that used `made` content tools do again what `earlier` did? */
export const madeAgain = (earlier, made) => earlier.made.some((t) => made.has(t));

/** The check of one run's answers (Verifier.review): {push}, {end} or null. */
export class RepeatCheck {
  // earlier: that run, or a function that finds it: a voice-direct run knows its words only once they are heard, and is
  // started with the same placeholder every time (audio-words.js), which made every new task a "repeat" (2027-01-01).
  constructor(earlier) { this.find = typeof earlier === "function" ? earlier : () => earlier || null; this.asked = false; }

  review(v, answer, said) {
    const earlier = this.find();
    if (!earlier || madeAgain(earlier, v.made) || notDoneClaim(answer, said)) return null;
    if (!this.asked) { this.asked = true; return { push: REPEAT_PUSH }; }
    return { end: unfinished(said) };
  }
}
