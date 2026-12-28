// Words of a spoken answer that come after its turnComplete (realtime.js). Mars-Live sometimes sends the last pieces of
// an answer's transcription after the turnComplete that ended the turn: in two test runs the voice had them while the
// run's answer stopped at "和" and before "...in Edge?" (Windows and macOS, 2026-12-24 and 2026-12-27). The run was
// still checking its answer then (6 and 14 s), so they are added to the turn's reply object, which the run reads when
// it finishes; nothing waits for them. They belong to the answer only while nothing else can have started: no new turn
// (ask resets brain.late), no user speech, interruption or tool call, and for LATE_MS at most. Words that come after
// the run finished are not added anywhere, and none are kept for the next turn.
import { joinHan } from "./han-spaces.js";

export const LATE_MS = 3000;

/** A turn ended: a spoken answer with words opens the window for its late words; anything else closes it. */
export function openLate(brain, reply, now = Date.now()) {
  brain.late = reply?.finishReason === "stop" && reply.text ? { reply, until: now + LATE_MS } : null;
}

/** A message that says something else began: the user spoke, Live was interrupted or calls a tool. */
const closes = (v) => !!(v.serverContent?.inputTranscription?.text || v.serverContent?.interrupted || v.toolCall || v.toolCallCancellation || v.voiceActivity);

/** True when a message that came while no turn waits belongs to the last answer (late words, its audio or completion). */
export function isLate(brain, v, now = Date.now()) {
  return !!(brain.late && !brain.handlers && v?.serverContent && !closes(v) && now <= brain.late.until);
}

/**
 * Takes a late message: its words go into the answer (not the text stream, which may have ended with the run); true
 * when it is not for the next turn.
 */
export function takeLate(brain, v, now = Date.now()) {
  if (!brain.late) return false;
  if (!isLate(brain, v, now)) { if (v?.serverContent || v?.toolCall || v?.toolCallCancellation || v?.voiceActivity) brain.late = null; return false; }
  const words = v.serverContent.outputTranscription?.text;
  if (words) {
    const { reply } = brain.late;
    reply.text = joinHan(`${reply.text}${words}`).trim();
  }
  return true;
}
