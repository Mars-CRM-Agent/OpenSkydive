// Rolling audio history for offline VAD (worker.js): Silero VAD cuts a speech segment where its probability
// crosses the threshold, which clips the opening 300-1100 ms of barge-in speech during echo cancellation
// (double-talk) and quiet starts. Prepending up to PRE_ROLL_SAMPLES before `seg.start`—never overlapping the
// previous segment—gives the offline recognizer the whole opening word, as SpeechGate's pre-roll does for Mars Voice.

export const PRE_ROLL_SAMPLES = 8000; // 0.5 s at 16 kHz: recovers clipped barge-in onsets without long leading silence
const IDLE_MARGIN = 16000; // 1.0 s extra while idle: covers minSpeechDuration + VAD latency
const MAX_KEEP = 25 * 16000; // hard cap: maxSpeechDuration (20 s) + trailing silence + pre-roll

export class VadHistory {
  constructor(preRoll = PRE_ROLL_SAMPLES) {
    this.preRoll = preRoll;
    this.chunks = [];
    this.fed = 0;
    this.prevEnd = 0;
  }

  /** Record a frame just fed to vad.acceptWaveform(). `active`: whether speech is currently detected. */
  push(samples, active = false) {
    const start = this.fed;
    this.chunks.push({ start, samples: samples.slice() });
    this.fed += samples.length;
    this.prune(active ? this.fed - MAX_KEEP : Math.max(this.prevEnd, this.fed - (this.preRoll + IDLE_MARGIN)));
  }

  /** Prepend up to `preRoll` samples before `seg.start` (clamped to `prevEnd`), then advance `prevEnd`. */
  prepend(seg) {
    const segEnd = seg.start + seg.samples.length;
    const from = Math.max(this.prevEnd, seg.start - this.preRoll);
    this.prevEnd = Math.max(this.prevEnd, segEnd);
    const pre = this.slice(from, seg.start);
    this.prune(this.prevEnd);
    if (!pre.length) return seg.samples;
    const out = new Float32Array(pre.length + seg.samples.length);
    out.set(pre);
    out.set(seg.samples, pre.length);
    return out;
  }

  slice(from, to) {
    if (to <= from || !this.chunks.length) return new Float32Array(0);
    const actualFrom = Math.max(from, this.chunks[0].start);
    if (to <= actualFrom) return new Float32Array(0);
    const out = new Float32Array(to - actualFrom);
    for (const c of this.chunks) {
      const cEnd = c.start + c.samples.length;
      if (cEnd <= actualFrom) continue;
      if (c.start >= to) break;
      const a = Math.max(actualFrom, c.start), b = Math.min(to, cEnd);
      out.set(c.samples.subarray(a - c.start, b - c.start), a - actualFrom);
    }
    return out;
  }

  prune(before) {
    while (this.chunks.length && this.chunks[0].start + this.chunks[0].samples.length <= before) this.chunks.shift();
  }
}
