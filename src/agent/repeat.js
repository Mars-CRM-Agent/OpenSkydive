// The same request sent again in one conversation. A thread keeps every run's messages, so a planner asked
// "打开备忘录，画一个鹈鹕骑自行车" a second time read its own earlier "已画好", looked at the note that earlier run drew
// (or at nothing), and answered "已画好" again: no new drawing, and the run counted as done and kept its credits
// (v0.1.53, 2026-12-24: 4 of 5 repeats in one thread). The words alone say nothing new, so two structural checks:
//   1. the user message of a run whose words match an earlier run of this thread that changed an app carries
//      REPEAT_NOTE: sending it again means doing it again, unless doing it twice would be wrong or pointless;
//   2. such a run that answers without having changed anything (Verifier.acted) is sent back once (REPEAT_PUSH);
//      a second answer that still changed nothing ends the run as not done (refunded, refund.js), unless the
//      planner itself said "NOT DONE:" (it declined to redo it and asked), which ends with its own words.
// A request whose earlier run changed nothing (open an app, a question) is neither marked nor checked, and a
// follow-up in other words ("再大一点") is not a repeat.
import { notDone, notDoneClaim } from "./verify.js";

const norm = (t) => String(t ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

/** Do two requests have the same words (case, spaces and punctuation aside)? */
export const sameRequest = (a, b) => !!norm(a) && norm(a) === norm(b);

export const REPEAT_NOTE = "[Asked again: the user sent these same words earlier in this conversation, and an earlier run did it; " +
  "what that run made is already on screen. Sending them again means doing it again now, as new work (a new note, a new drawing, " +
  "a new item), unless doing it twice would be wrong or pointless: sending, posting, paying, buying or deleting again. Then do not " +
  "redo it: answer starting with \"NOT DONE:\", say it was done earlier, and ask whether to do it again. Never say this run did " +
  "something it did not do.]";

export const REPEAT_PUSH = "Nothing was done in this run: none of its steps changed any app. The user sent the same request again after an " +
  "earlier run did it, so what the screen shows is that earlier result, not this run's. Do it again now as new work, or, if doing it " +
  "twice would be wrong or pointless (sending, posting, paying, buying or deleting again), answer starting with \"NOT DONE:\", say it " +
  "was done earlier, and ask whether to do it again.";

const WHY = { zh: "这次没有执行任何操作，屏幕上的是上一次的结果", en: "nothing was done this time; the screen shows the earlier result" };

/** The runs of one thread: their words and whether they changed an app. */
export class Asked {
  constructor() { this.runs = []; }

  /** Records a finished run. */
  add(instruction, acted) { if (norm(instruction)) this.runs.push({ instruction, acted: !!acted }); this.runs = this.runs.slice(-20); }

  /** Did an earlier run with these words change an app? */
  repeats(instruction) { return this.runs.some((r) => r.acted && sameRequest(r.instruction, instruction)); }
}

/** The check of one run's answers (Verifier.review): {push}, {end} or null. */
export class RepeatCheck {
  constructor(repeat) { this.repeat = !!repeat; this.asked = false; }

  review(v, answer, said) {
    if (!this.repeat || v.acted || notDoneClaim(answer, said)) return null;
    if (!this.asked) { this.asked = true; return { push: REPEAT_PUSH }; }
    return { end: notDone(notDone("", said).startsWith("未") ? WHY.zh : WHY.en, said) };
  }
}
