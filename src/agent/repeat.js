// The same request sent again in one conversation. A thread keeps every run's messages, so a planner asked
// "打开备忘录，画一个鹈鹕骑自行车" a second time read its own earlier "已画好", looked at the note that earlier run drew
// (or at nothing), and answered "已画好" again: no new drawing, and the run counted as done and kept its credits
// (v0.1.53, 2026-12-24: 4 of 5 repeats in one thread). The words alone say nothing new, so two structural checks:
//   1. the user message of a run whose words match an earlier run of this thread that changed an app carries
//      REPEAT_NOTE: sending it again means doing it again, unless doing it twice would be wrong or pointless;
//   2. such a run that answers without having made anything again is sent back once (REPEAT_PUSH); a second
//      such answer ends the run as not done (refunded, refund.js), unless the planner itself said "NOT DONE:" (it
//      declined to redo it and asked), which ends with its own words. "Made again" is by tool, never by the
//      answer's words: the run used a tool that makes content (draw, type_text, a native tool) that the earlier
//      run used, or any change when the earlier run made content only by clicks and keys. On v0.1.53 one repeat
//      clicked into the earlier note, observed it and answered "已画好"; a check on any change let it through.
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

export const REPEAT_PUSH = "This run has not done it again yet. The user sent the same request again after an earlier run did it, so what the screen shows is that earlier result, not this run's. Do it again now as new work, or, if doing it " +
  "twice would be wrong or pointless (sending, posting, paying, buying or deleting again), answer starting with \"NOT DONE:\", say it " +
  "was done earlier, and ask whether to do it again.";

const WHY = { zh: "这次没有重新做，屏幕上的是上一次的结果", en: "it was not done again this time; the screen shows the earlier result" };

/** Tools that make content, as opposed to clicks and keys that may only navigate (verify.js Verifier.made). */
export const MAKES = new Set(["draw", "type_text"]);

/** The runs of one thread: their words, whether they changed an app, and the content tools they used. */
export class Asked {
  constructor() { this.runs = []; }

  /** Records a finished run; made: the content tools it used. */
  add(instruction, acted, made = []) { if (norm(instruction)) this.runs.push({ instruction, acted: !!acted, made: [...made] }); this.runs = this.runs.slice(-20); }

  /** The newest earlier run with these words that changed an app, or null. */
  repeats(instruction) { return this.runs.findLast((r) => r.acted && sameRequest(r.instruction, instruction)) ?? null; }
}

/** Did a run that used `made` content tools, and changed an app if `acted`, do again what `earlier` did? */
export const madeAgain = (earlier, acted, made) => (earlier.made.length ? earlier.made.some((t) => made.has(t)) : acted);

/** The check of one run's answers (Verifier.review): {push}, {end} or null. */
export class RepeatCheck {
  constructor(earlier) { this.earlier = earlier || null; this.asked = false; }

  review(v, answer, said) {
    if (!this.earlier || madeAgain(this.earlier, v.acted, v.made) || notDoneClaim(answer, said)) return null;
    if (!this.asked) { this.asked = true; return { push: REPEAT_PUSH }; }
    return { end: notDone(notDone("", said).startsWith("未") ? WHY.zh : WHY.en, said) };
  }
}
