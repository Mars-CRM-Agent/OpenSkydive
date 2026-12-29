// A short take said well after the computer's own voice stopped is the user's, for apps that do not measure it.
// The echo filter (voicecmd.js) judges by words alone: a take made mostly of words the voice said in the last
// seconds is left out. So "擦掉", said seconds after the voice said "已经擦掉并画好函数了", was dropped and the
// request did nothing (Windows bench 2026-12-26, "intent ignored by echo").
//
// Apps that send voice_quiet_ms (PR #301, echo-reply.js) say how long the voice had been silent when the take's
// sound began. Apps already installed send nothing, so the service measures it itself, from two times it knows:
//   - when its own voice ends: VoiceOut keeps each line's `at` as the send time plus the audio sent so far
//     (voiceout.js echo/audio), the end of playback if the app plays without delay;
//   - when the take's sound began: the first partial of the take on POST /agent/early, which the apps post while
//     the user speaks (EarlyVoice.swift, AgentClient.cs EarlyAsync).
// Echo is heard while the voice plays, so its first partial comes before the voice ends; a person answering starts
// later. LATE_GAP_MS covers the 0.3 s reverberation, the app's playback buffer beyond the estimate and the
// recognizer's partial delay. Everything else keeps the word filter: a take with no early partial (an app that posts
// none), a take that began while the voice played, a long take, and a take that is a whole line the voice said,
// so the computer's voice never answers a pay, send or delete confirmation for the user.

import { units } from "./voicecmd.js";

/** Silence between the end of the voice (as sent) and the first partial of the take. */
export const LATE_GAP_MS = 1500;
/** At most this many units (CJK characters, Latin words), as echo-reply.js REPLY_UNITS. */
export const LATE_UNITS = 12;

const join = (text) => units(text).join(" ");

/**
 * True when `take` began at least LATE_GAP_MS after the voice ended, is short, and is not a whole voiced line.
 * `voiceEnd`, `takeStart`: epoch ms, or null when unknown (then never).
 */
export function isLateReply(take, spoken, { voiceEnd, takeStart }) {
  if (!Number.isFinite(voiceEnd) || !Number.isFinite(takeStart) || takeStart - voiceEnd < LATE_GAP_MS) return false;
  const u = units(take);
  if (!u.length || u.length > LATE_UNITS) return false;
  const lines = (Array.isArray(spoken) ? spoken : [spoken]).filter((x) => typeof x === "string" && x.trim());
  const whole = u.join(" ");
  return !lines.some((l) => join(l) === whole);
}

/** When each recent voice take's sound began: the first POST /agent/early with words for its take id. */
export class TakeStarts {
  constructor({ now = () => Date.now(), keep = 8 } = {}) { Object.assign(this, { now, keep }); this.takes = new Map(); }

  /** A partial of take `id` arrived; the first one with words marks the take's start. */
  heard(id, text) {
    const key = String(id ?? "");
    if (!key || this.takes.has(key) || typeof text !== "string" || !text.trim()) return;
    this.takes.set(key, this.now());
    while (this.takes.size > this.keep) this.takes.delete(this.takes.keys().next().value);
  }

  /** The start of the take that just ended (the latest one), or null. */
  latest() { let at = null; for (const v of this.takes.values()) at = v; return at; }
}

const bare = (s) => String(s ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

/**
 * The time the service's own voice ends, when every line the app reports saying lately (`appLines`) is the service's
 * own voice (`own`: VoiceOut lines {at, text}); null when none played or the app said a line of its own, whose end
 * the service cannot know.
 */
export function ownVoiceEnd(appLines, own) {
  if (!own.length) return null;
  const mine = own.map((v) => bare(v.text)).filter(Boolean);
  const foreign = appLines.map(bare).filter(Boolean).some((a) => !mine.some((m) => m.includes(a) || a.includes(m)));
  return foreign ? null : Math.max(...own.map((v) => v.at));
}

/** POST /agent/early: notes when take `body.take` began, before any echo check (an echo partial marks it too). */
export function noteTake(runs, body) { (runs.takeStarts ??= new TakeStarts({ now: () => runs.voice?.now?.() ?? Date.now() })).heard(body.take, body.text); } // the clock of its voice line ends

/**
 * POST /agent/intent from an app that sends no voice_quiet_ms: true when the take is a late reply, to be kept from
 * the echo filter. `appLines`: the app's body.spoken; `ECHO_MS`: the service's own window.
 */
export function keepLateReply(runs, body, appLines, echoMs) {
  if (body.voice_quiet_ms != null) return false; // the app measured it (echo-reply.js)
  const own = runs.voice?.linesLately?.(echoMs) ?? [];
  const voiceEnd = ownVoiceEnd(appLines, own), takeStart = runs.takeStarts?.latest() ?? null;
  const keep = isLateReply(body.text, [...appLines, ...own.map((v) => v.text)], { voiceEnd, takeStart });
  if (keep) runs.rt?.log?.(`agent intent kept a short take begun ${takeStart - voiceEnd} ms after its own voice ended`);
  return keep;
}
