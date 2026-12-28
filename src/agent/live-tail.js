// The end of a live generation's words (realtime.js). Mars-Live can send a spoken generation's turnComplete before the
// last of its output transcription: on the ROG (2026-12-27, v0.1.61) "计算器已打开。" played whole (1.25 s, as its 31
// audio tokens) while the run's answer, its history and the echo filter's line read "计算器已", and the run had ended
// on that turnComplete. So a turnComplete that ends a generation with audio whose words do not end a sentence is held
// until the transcription has been quiet for QUIET_MS (MAX_MS at most): what arrives meanwhile is delivered first, then
// the turnComplete. Anything else (audio, a tool call, an interruption) releases it at once. A generation whose words
// end a sentence is never held, so a complete answer ends its turn as before.

export const QUIET_MS = 300;
export const MAX_MS = 1500;

const ENDED = /[。！？.!?…]["'”’」』）)]*\s*$/u;

export class LiveTail {
  // deliver(v): the message on to the brain; log(line): how much came late, for the e2e logs.
  constructor(deliver, { log = () => {}, quietMs = QUIET_MS, maxMs = MAX_MS, timers = { set: setTimeout, clear: clearTimeout } } = {}) {
    Object.assign(this, { deliver, log, quietMs, maxMs, timers });
    this.reset();
  }

  reset() { this.clear(); this.held = null; this.audio = false; this.words = ""; this.late = ""; }

  push(v) {
    const sc = v?.serverContent;
    if (this.held) {
      if (sc?.outputTranscription?.text && onlyWords(v)) {
        this.late += sc.outputTranscription.text;
        this.deliver(v);
        this.arm(false);
        return;
      }
      this.release();
    }
    if (sc?.modelTurn?.parts?.some((p) => /^audio\//.test(p.inlineData?.mimeType ?? ""))) this.audio = true;
    if (sc?.outputTranscription?.text) this.words += sc.outputTranscription.text;
    if (sc?.interrupted || v?.toolCall || v?.toolCallCancellation) { this.audio = false; this.words = ""; }
    if (sc?.turnComplete && this.audio && this.words.trim() && !ENDED.test(this.words)) {
      this.held = v;
      this.arm(true);
      return;
    }
    if (sc?.turnComplete) { this.audio = false; this.words = ""; }
    this.deliver(v);
  }

  /** Deliver a held turnComplete now (an abort, a close, the timers). */
  release() {
    const v = this.held;
    if (!v) return;
    const late = this.late;
    this.reset();
    this.log(late ? `${late.length} characters of transcription after turnComplete ("${late.slice(0, 40)}")` : "no transcription after turnComplete");
    this.deliver(v);
  }

  arm(first) {
    this.timers.clear(this.quiet);
    this.quiet = this.timers.set(() => this.release(), this.quietMs);
    if (first) this.cap = this.timers.set(() => this.release(), this.maxMs);
  }

  clear() { this.timers.clear(this.quiet); this.timers.clear(this.cap); this.quiet = this.cap = null; }
}

// A message that carries only transcription (and usage), nothing that changes the turn.
function onlyWords(v) {
  const sc = v.serverContent;
  if (v.toolCall || v.toolCallCancellation || v.setupComplete) return false;
  return !sc.modelTurn && !sc.interrupted && !sc.turnComplete && !sc.generationComplete;
}
