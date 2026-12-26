// What spoken feedback says outside live video (founder 2026-12-24 19:34, v0.1.50: "不停地说『好的好的』。那应该是一段
// 时间的任务完成一次之后，汇总说一个『好的』"): nothing while a task starts or works (the HUD shows that), then one
// short line when the stretch of work is over. Several instructions in a row are answered together once the last
// one is done; a correction steered into a run belongs to that run. A failure or a question for the user is said at
// once, since the user has to act. While the user is speaking (a partial take within HUSH_MS) nothing is said.
// Answers lose a leading acknowledgement ("好的，", "Sure,"): the summary says it once at most.

import { briefAnswer, speechLang } from "./narrate.js";

export const SETTLE_MS = 1500; // after the last result, how long another instruction may still join the summary
export const HUSH_MS = 2000; // a partial take this recent means the user is speaking: hold the summary
const MAX = 90; // CJK characters of one summary (Latin text gets twice as many)
const ACK = /^(?:好的|好啊|好|嗯|行|明白了?|收到|没问题|沒問題|ok(?:ay)?|sure|got it|alright|all right)(?:[，,。.!！、\s]+|$)/iu;
const DONE = { "zh-Hans": "好的，都办好了。", "zh-Hant": "好的，都辦好了。", en: "All done." };

/** An answer as one part of a summary: cut for speech, without its leading "好的，". "" when nothing else is left. */
export function plainResult(text) {
  let s = briefAnswer(text);
  for (let i = 0; i < 2 && ACK.test(s); i++) s = s.replace(ACK, "").trim();
  return s;
}

/** Does the answer wait for the user (a question, something they must do themselves)? */
export const asksUser = (text) => /[?？]\s*$/u.test(String(text ?? "").trim()) || /(?:请你|请您|需要你|需要您|麻烦你|麻烦您|請你|請您|需要妳)(?:先|手动|手動|自己|本人|确认|確認|登录|登入|选择|選擇|输入|輸入)/u.test(String(text ?? ""));

// A part a later part already says (a steered run's earlier answer that its last answer repeats, in the same or other
// words: "12×8 等于 96" before "12×8 是 96…") is said once: its words, or every number it holds, are in the later part.
const bare = (s) => s.replace(/[\p{P}\p{S}\s]+/gu, "").toLowerCase();
const nums = (s) => s.match(/\d+(?:\.\d+)?/g) ?? [];
const repeats = (p, q) => bare(q).includes(bare(p)) || (nums(p).length > 0 && nums(p).every((n) => nums(q).includes(n)));
const said = (parts) => parts.filter((p, i) => !parts.slice(i + 1).some((q) => repeats(p, q)));

/** One line from the parts, newest kept when they do not all fit. */
export function joinParts(parts, lang) {
  const cjk = lang !== "en", max = cjk ? MAX : MAX * 2, out = [];
  let size = 0;
  for (const p of said(parts.filter(Boolean)).reverse()) {
    const part = cjk && !/[。！？!?.…]$/u.test(p) ? `${p}。` : p;
    if (out.length && size + part.length > max) break;
    out.unshift(part);
    size += part.length;
  }
  return out.length ? out.join(cjk ? "" : " ") : DONE[lang] ?? DONE.en;
}

/**
 * Collects the answers of a stretch of work and speaks them once. `speak(run, text)` says a line; `busy()` is true
 * while a run is still working. `now`, `setTimer` and `clearTimer` are injected by tests.
 */
export class Summary {
  constructor(speak, { busy = () => false, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, settleMs = SETTLE_MS, hushMs = HUSH_MS } = {}) {
    Object.assign(this, { speak, busy, now, setTimer, clearTimer, settleMs, hushMs });
    this.parts = []; // [{run, text, lang}]
    this.timer = null;
    this.heardAt = -Infinity;
  }

  /** The user is speaking (a partial take arrived). */
  heard() { this.heardAt = this.now(); }

  /** A run's answer. `ok` false or a question is said now, with what is waiting; else it waits for the stretch to end. */
  result(run, text, { ok = true, words = "" } = {}) {
    const lang = speechLang(`${words} ${text}`);
    this.parts.push({ run, text: plainResult(text), lang });
    if (!ok || asksUser(text)) return this.flush();
    this.wait();
  }

  wait() {
    this.clearTimer(this.timer);
    this.timer = this.setTimer(() => this.check(), this.settleMs);
    this.timer?.unref?.();
  }

  check() {
    this.timer = null;
    if (!this.parts.length) return;
    if (this.busy() || this.now() - this.heardAt < this.hushMs) return this.wait();
    this.flush();
  }

  flush() {
    this.clearTimer(this.timer);
    this.timer = null;
    const parts = this.parts.splice(0);
    if (!parts.length) return;
    const last = parts.at(-1);
    this.speak(last.run, joinParts(parts.map((p) => p.text), last.lang));
  }

  /** The user stopped the work or the voice: what was waiting is not said. */
  drop() { this.clearTimer(this.timer); this.timer = null; this.parts = []; }
}
