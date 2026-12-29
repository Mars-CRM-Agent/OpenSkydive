// How much a live generation said, in numbers only, for the local log (runs.js). A spoken answer's text once read
// "计算结果" while its voice said the whole result (Windows, 2026-12-28); in two other test runs the last words of an
// answer came after turnComplete, so the voice had them and the answer did not. This counts such generations without
// changing anything: each spoken generation logs its audio length, its character count, whether its words end a
// sentence, whether it was interrupted or ended in a tool call, how many characters came after turnComplete ("late"),
// and "short yes" when its text looks cut. Never the words themselves.
//
// "short" means: not interrupted, no tool call, some words, at least MIN_AUDIO_MS of audio, and words that stop on a
// Chinese or Japanese character without closing punctuation. Audio length and character counts alone do not tell a
// cut text from a whole one: Live often sends the whole sentence with the first audio chunk, and an answer's audio
// carries silence ("408" took as long as "计算结果" in 20 traced turns). A whole answer ends with punctuation or, as a
// bare number or name, with a digit or a Latin letter.

export const MIN_AUDIO_MS = 800;
export const AUDIO_TOKENS_PER_S = 25; // Live's audio output tokens per second of speech

const ENDED = /[。！？.!?…]["'”’」』）)]*\s*$/u;
const KANA_HAN_END = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]\s*$/u;

/** True when a generation's text looks cut short; null when there is no audio length to judge by. */
export function looksCut({ audioMs, text, interrupted, tool }) {
  if (audioMs == null) return null;
  const words = String(text ?? "").trim();
  return !interrupted && !tool && words.length > 0 && audioMs >= MIN_AUDIO_MS && !ENDED.test(words) && KANA_HAN_END.test(words);
}

/** The audio length of a generation: its audio output tokens when Live reports them, else the PCM bytes received. */
export function audioMsOf(usage, bytes, rate) {
  const tokens = (usage?.responseTokensDetails ?? []).find((d) => d.modality === "AUDIO")?.tokenCount;
  if (tokens) return Math.round((tokens / AUDIO_TOKENS_PER_S) * 1000);
  if (bytes) return Math.round((bytes / 2 / rate) * 1000);
  return null;
}

import { LATE_MS } from "./live-late.js";

export class LiveWords {
  // log(line): one line per spoken generation, numbers only. The line waits for words that come after turnComplete
  // (counted as "late", live-late.js decides which) until anything else comes or LATE_MS pass; nothing else waits for it.
  constructor(log, { lateMs = LATE_MS, timers = { set: setTimeout, clear: clearTimeout } } = {}) {
    Object.assign(this, { log, lateMs, timers, pending: null, timer: null });
    this.reset();
  }

  reset() { Object.assign(this, { bytes: 0, rate: 24000, text: "", heard: false, interrupted: false, tool: false }); }

  /** Every message of a Gemini Live or Mars-Live session, in order; late: it belongs to the answer that already ended. */
  push(v, late = false) {
    if (!v || typeof v.type === "string") return;
    const sc = v.serverContent;
    if (late) {
      if (this.pending && sc?.outputTranscription?.text) this.pending.late += [...sc.outputTranscription.text.replace(/\s+/g, "")].length;
      return;
    }
    if (this.pending && (sc || v.toolCall || v.toolCallCancellation)) this.flush();
    const audio = (sc?.modelTurn?.parts ?? []).filter((p) => /^audio\//.test(p.inlineData?.mimeType ?? ""));
    for (const p of audio) {
      this.heard = true;
      this.bytes += Buffer.byteLength(p.inlineData.data ?? "", "base64");
      this.rate = Number(/rate=(\d+)/.exec(p.inlineData.mimeType)?.[1]) || 24000;
    }
    if (sc?.outputTranscription?.text) this.text += sc.outputTranscription.text;
    if (sc?.interrupted || v.toolCallCancellation) this.interrupted = true;
    if (v.toolCall) this.tool = true;
    if (sc?.turnComplete) this.end(v.usageMetadata);
  }

  end(usage) {
    if (this.heard || this.text.trim()) {
      const audioMs = audioMsOf(usage, this.bytes, this.rate);
      this.pending = {
        audioMs, chars: [...this.text.replace(/\s+/g, "")].length, ended: ENDED.test(this.text.trim()), interrupted: this.interrupted, tool: this.tool, late: 0,
        cut: looksCut({ audioMs, text: this.text, interrupted: this.interrupted, tool: this.tool }),
      };
      this.timer = this.timers.set(() => this.flush(), this.lateMs);
      this.timer?.unref?.();
    }
    this.reset();
  }

  /** Write the waiting line now (the next generation started, the timer ran out, or the session closed). */
  flush() {
    this.timers.clear(this.timer); this.timer = null;
    const p = this.pending; if (!p) return;
    this.pending = null;
    const yn = (b) => (b ? "yes" : "no");
    this.log(`words: audio ${p.audioMs ?? "?"} ms, ${p.chars} characters, sentence end ${yn(p.ended)}, interrupted ${yn(p.interrupted)}, tool ${yn(p.tool)}, late ${p.late} characters, short ${p.cut == null ? "?" : yn(p.cut)}`);
  }
}
