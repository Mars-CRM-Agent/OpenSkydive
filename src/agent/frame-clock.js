// The clock of a live video session. Live models see each video frame with its time, and on a hosted session that time is
// Unix time in minutes and seconds ("29970512:48"), which no part of OpenSkydive sends. A model took it for a sum: told only
// to switch to another app, it typed "29970512/48=" into the Calculator that was open (Mars-Live 1.0, 2026-12-26; 11 of 78
// recorded takes named the number). CLOCK_NOTE, part of VIDEO_NOTE (realtime.js), tells the model what the number is; this
// check is the part that does not depend on the model: such a number is never typed into the user's app.

export const CLOCK_NOTE = "The video may carry its own clock, a long number such as 29000000:15 that grows by itself: it is the " +
  "time of a frame, never something on the screen, never a sum and never part of the request. Do not type it, say it or calculate with it.";

export const CLOCK_TYPED = "that number is the clock of the live video, not something the user asked for or an app shows; nothing was typed. " +
  "Go on with the user's request, or answer if it is done.";

const SLACK_MIN = 3; // a frame may be a little older than the call that quotes it
const plain = (s) => String(s ?? "").replace(/[\s,，_]/g, "");

function hasClock(run, s, now) {
  const text = plain(s), minute = Math.floor(now / 60000);
  const hit = (text.match(/\d+/g) ?? []).find((n) => n.length === String(minute).length && Math.abs(Number(n) - minute) <= SLACK_MIN);
  return !!hit && !plain((run.said ?? []).join(" ")).includes(hit);
}

/** True when a run with live video would type the video's clock: the present Unix minute, which the user did not say. */
export const typesClock = (run, name, args, now = Date.now()) => name === "type_text" && !!run.video && hasClock(run, args?.text, now);

/** What the model said, without the sentences that say the clock. With nothing else in it, its answer before that stands:
 *  asked once more after "Zorka is open", a model answered only "29972009:10" (Windows, 2026-12-27). */
export function withoutClock(run, text, now = Date.now()) {
  if (!run.video || !text) return text;
  if (!hasClock(run, text, now)) return (run.lastText = text);
  const kept = text.split(/(?<=[。！？!?\n]|\.\s)/).filter((s) => !hasClock(run, s, now)).join("").trim();
  return /[\p{L}\p{N}]/u.test(kept) ? (run.lastText = kept) : run.lastText ?? "";
}
