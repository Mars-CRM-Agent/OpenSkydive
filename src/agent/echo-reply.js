// A short reply said after the computer's voice stopped is the user's, even when its words are the voice's own.
// The echo filter (voicecmd.js) judges by words alone: a take made mostly of words the voice said in the last
// seconds is left out. A reply to a question is made of the question's words ("要删除这 3 个文件吗？说确认或取消。"
// -> "确认"; "需要我继续吗" -> "继续"; "Should I send it?" -> "send it"), so the user's answer was dropped as echo and
// the bar did nothing (a Windows user, 2026-12-26: "确认的时候语音说话他也没有反应").
//
// Words cannot tell the user's "确认" from the voice's "确认"; time can. The apps send `voice_quiet_ms` with a take:
// how long the voice had been silent when the sound of the take's last words began (0 when it was still playing,
// or played again since; left out when no voice played lately). Echo is heard while the voice plays and fades
// within about 0.3 s of reverberation after it; a person answering starts later than that. So a short take whose
// sound began at least REPLY_GAP_MS after the voice stopped is not echo. Everything else keeps the word filter:
// a reply said over the voice is still left out (the user says it again once the voice stops), and a take that is
// a whole line the voice said ("确认。") is left out at any time, so the computer's voice never answers for the user.

import { units } from "./voicecmd.js";

/** Silence the voice must have kept before the reply's sound began. */
export const REPLY_GAP_MS = 400;
/** At most this many units (CJK characters, Latin words): a reply or a short repeat, not a long sentence that may hold a late echo. */
export const REPLY_UNITS = 12;

const join = (text) => units(text).join(" ");

/**
 * True when `take` is a short reply the user said after the voice stopped: kept from the echo filter.
 * `quietMs`: the apps' voice_quiet_ms (undefined from an app that does not send it: never a reply then).
 */
export function isReplyAfterVoice(take, spoken, quietMs) {
  const q = Number(quietMs);
  if (quietMs === undefined || quietMs === null || !Number.isFinite(q) || q < REPLY_GAP_MS) return false;
  const u = units(take);
  if (!u.length || u.length > REPLY_UNITS) return false;
  const lines = (Array.isArray(spoken) ? spoken : [spoken]).filter((x) => typeof x === "string" && x.trim());
  const whole = u.join(" ");
  return !lines.some((l) => join(l) === whole);
}
