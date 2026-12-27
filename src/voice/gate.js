// Voice activity gate for Mars Voice (mars.js): the apps stream the microphone to the service all the time in
// voice mode, and only stretches with speech go on to the account server, which bills every second it hears.
// Energy against an adaptive noise floor, in 20 ms frames of 16 kHz Float32 audio. Speech starts when 8 of the
// last 15 frames (160 ms in 300 ms) are voiced, so a key click or a cough does not open a dictation; the last
// 0.8 s before that goes with it (pre-roll), so the first word is whole. Speech ends after 2 s without a voiced
// frame, or after 0.8 s when it had under 0.9 s of voiced frames after the onset: a word said alone ("退出", "stop") settles
// about 1.2 s sooner, so a spoken exit collapses the bar sooner (PR #228); the apps still join what follows. The floor follows quiet frames quickly and loud ones slowly, so a fan that starts mid-take stops counting
// as speech after a while; `raise()` lifts it at once when a dictation heard no words. The floor is kept for the
// process (SHARED), so a take that starts with speech is judged against the room heard before it.
export const RATE = 16000;
export const FRAME = 320; // 20 ms
const WINDOW = 15; // onset window, frames
const ONSET = 8; // voiced frames in the window that start speech
const HANG = 100; // unvoiced frames that end speech (2 s)
const SHORT = 45; // speech with fewer voiced frames than this (0.9 s after the onset) is a word or two said alone
const SHORT_HANG = 40; // unvoiced frames that end such a word (0.8 s)
const PRE_ROLL = 40; // frames kept before speech starts (0.8 s)
const RATIO = 3; // voiced: about 9.5 dB over the floor
const MIN_LEVEL = 0.003; // and at least about -50 dBFS
const START_FLOOR = 0.001; // a quiet room (-60 dBFS) until one is measured

export const newFloor = () => ({ floor: START_FLOOR });
export const SHARED = newFloor();

/** Whether a frame of this level is voiced, against the room's floor, which then follows it. */
export function track(room, l) {
  const voiced = l > Math.max(room.floor * RATIO, MIN_LEVEL);
  // Down fast, up slowly while quiet, up very slowly while loud (about 63% of the way in 10 s).
  room.floor = Math.max(room.floor + (l - room.floor) * (l < room.floor ? 0.2 : voiced ? 0.002 : 0.02), 1e-5);
  return voiced;
}

export class SpeechGate {
  constructor(shared = SHARED) {
    Object.assign(this, { shared, rest: new Float32Array(0), recent: [], ring: [], speaking: false, quiet: 0, voiced: 0 });
  }

  /** The level a frame must pass to be voiced. */
  get threshold() { return Math.max(this.shared.floor * RATIO, MIN_LEVEL); }

  /**
   * Feeds samples. `onFrame(frame, event)` gets every 20 ms frame in order, `event` "start" (with `preRoll`, the
   * frames before it, the start frame included) or "end" on the frames where speech starts or ends.
   */
  push(samples, onFrame) {
    let buf = samples;
    if (this.rest.length) { buf = new Float32Array(this.rest.length + samples.length); buf.set(this.rest); buf.set(samples, this.rest.length); }
    let at = 0;
    for (; at + FRAME <= buf.length; at += FRAME) this.frame(buf.slice(at, at + FRAME), onFrame);
    this.rest = buf.slice(at);
  }

  frame(f, onFrame) {
    const voiced = track(this.shared, level(f));
    this.recent.push(voiced);
    if (this.recent.length > WINDOW) this.recent.shift();
    this.ring.push(f);
    if (this.ring.length > PRE_ROLL) this.ring.shift();
    if (!this.speaking) {
      if (this.recent.filter(Boolean).length >= ONSET) {
        this.speaking = true;
        this.quiet = 0;
        this.voiced = 0;
        onFrame(f, "start", this.ring.slice());
      } else onFrame(f, null);
      return;
    }
    this.quiet = voiced ? 0 : this.quiet + 1;
    if (voiced) this.voiced++;
    if (this.quiet >= HANG || (this.voiced < SHORT && this.quiet >= SHORT_HANG)) { this.speaking = false; this.recent = []; onFrame(f, "end"); return; }
    onFrame(f, null);
  }

  /** Voiced frames in the onset window: speech that may have started when the audio stopped. */
  get pending() { return this.speaking ? 0 : this.recent.filter(Boolean).length; }

  /** The frames kept before now (pre-roll), for a dictation opened without an onset. */
  preRoll() { return this.ring.slice(); }

  /** Ends speech now (the dictation was stopped from outside). */
  reset() { this.speaking = false; this.recent = []; this.quiet = 0; }

  /** A dictation heard only noise: count this level as the room from now on. */
  raise(level) { this.shared.floor = Math.max(this.shared.floor, level / RATIO * 1.2); }
}

/** RMS of a frame. */
export function level(f) {
  let sum = 0;
  for (let i = 0; i < f.length; i++) sum += f[i] * f[i];
  return f.length ? Math.sqrt(sum / f.length) : 0;
}
