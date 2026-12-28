// When the user spoke, by sound: every stretch of speech the service hears on /voice/stream, with the text Mars Voice
// settled for it. A spoken yes to a payment question counts only when nothing else was said right before it
// (consent/alone.js), and text cannot tell: it comes one or two seconds after the sound, in pieces, and a short word can
// be missing from it. Kept in memory only, for KEEP_MS. Engines the apps run themselves (Apple, Windows speech, Doubao)
// send no audio here; for those the apps send the stretches with the words (`sounds`, consent/routes.js).
import { FRAME, RATE, level, newFloor, track } from "./gate.js";

export const SPLIT_MS = 250; // a silence this long ends a stretch: longer than any inside a word said without a pause
export const MIN_SOUND_MS = 80; // less voiced sound than this is a click, not a word
const KEEP_MS = 90_000;
const FRESH_MS = 10_000; // the service's own record is used while its last audio is this recent
const FRAME_MS = (FRAME / RATE) * 1000;

export class SpeechLog {
  constructor(now = Date.now) {
    Object.assign(this, { now, floor: newFloor(), stretches: [], bursts: [], lastAudio: null });
  }

  /** The service has heard the microphone lately, so its record covers what was just said. */
  get fresh() { return this.lastAudio != null && this.now() - this.lastAudio < FRESH_MS; }

  /** One microphone stream: feed it every chunk as it arrives. */
  stream() {
    const id = Symbol("stream");
    let rest = new Float32Array(0), at = 0, open = null; // at: ms of this stream's audio so far
    return (samples) => {
      const buf = new Float32Array(rest.length + samples.length);
      buf.set(rest); buf.set(samples, rest.length);
      const now = this.lastAudio = this.now(), left = Math.floor(buf.length / FRAME) * FRAME_MS;
      let i = 0;
      for (; i + FRAME <= buf.length; i += FRAME, at += FRAME_MS) {
        if (!track(this.floor, level(buf.subarray(i, i + FRAME)))) continue;
        const from = now - left + (i / FRAME) * FRAME_MS, to = from + FRAME_MS;
        if (open && at - open.end < SPLIT_MS) Object.assign(open, { to: Math.max(open.to, to), end: at + FRAME_MS, voiced: open.voiced + FRAME_MS });
        else this.stretches.push(open = { stream: id, from, to, start: at, end: at + FRAME_MS, voiced: FRAME_MS });
      }
      rest = buf.slice(i);
      this.prune();
    };
  }

  /** A dictation on the account server: its audio, then its text ("" when it failed or heard no words). */
  burst() {
    const b = { from: this.now(), to: null, text: null };
    this.bursts.push(b);
    return { stop: () => { b.to ??= this.now(); }, settle: (text) => { b.to ??= this.now(); b.text ??= String(text ?? "").trim(); } };
  }

  /** Stretches long enough to be a word, oldest first. */
  sounds() { return this.stretches.filter((s) => s.voiced >= MIN_SOUND_MS); }

  prune() {
    const old = this.now() - KEEP_MS;
    while (this.stretches[0]?.to < old) this.stretches.shift();
    while (this.bursts[0]?.to != null && this.bursts[0].to < old) this.bursts.shift();
  }
}

/** Silence between two stretches: by the audio's own clock within one stream, which a late chunk cannot stretch. */
export function gapMs(a, b) {
  const wall = b.from - a.to;
  return a.stream && a.stream === b.stream ? Math.min(wall, b.start - a.end) : wall;
}

/** The apps' own stretches, [[ms ago it began, ms ago it ended], …], joined where the silence is too short to count. */
export function appSounds(list, now) {
  const out = [];
  for (const [began, ended] of list.filter((s) => Array.isArray(s) && s.every(Number.isFinite)).sort((a, b) => b[0] - a[0])) {
    const s = { from: now - began, to: now - ended }, last = out.at(-1);
    if (last && s.from - last.to < SPLIT_MS) last.to = Math.max(last.to, s.to); else out.push(s);
  }
  return out;
}

/** What this service has heard. */
export const SPEECH = new SpeechLog();
