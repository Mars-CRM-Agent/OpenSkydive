// Qwen3-ASR's raw output carries its own framing, "language Chinese<asr_text>退出。"; the language part is sometimes
// hallucinated ("语言类型人类<asr_text>退出。", seen on a test Mac, 2026-12-24). Only the words after the last
// <asr_text> are what was said: with the prefix left on, "退出" no longer matched the exit words (exitcmd.js).
export function asrText(raw) {
  const s = String(raw ?? "");
  const at = s.lastIndexOf("<asr_text>");
  return (at >= 0 ? s.slice(at + "<asr_text>".length) : s).replace(/<\/?[a-z_]+>/gi, "").trim();
}

// Qwen3-ASR takes the app's vocabulary as a prompt and, on a short or unclear utterance, can answer with that list
// instead of the words ("Agent Excel OpenSkydive 鹈鹕 Mars …", seen offline on a test Mac, 2026-12-25). Text made
// of three or more different vocabulary words and next to nothing else is that echo, not speech ("停止停止停止" is
// speech). The echo can misspell a word or two and is cut at the model's 128 tokens ("…美团 马了么 哔哩哔哩…", "钩钉"), so
// up to a tenth of it may be left over; with only two characters allowed such an echo went to the agent as an instruction.
export function vocabularyEcho(text, hotwords) {
  const words = String(hotwords ?? "").split(",").map((w) => w.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (words.length < 3) return false;
  let rest = String(text ?? ""), found = 0;
  for (const w of words) { const parts = rest.split(w); if (parts.length > 1) found += 1; rest = parts.join(" "); }
  const left = rest.replace(/[\s\p{P}]/gu, "").length, all = String(text ?? "").replace(/[\s\p{P}]/gu, "").length;
  return found >= 3 && left <= Math.max(2, all * 0.1); // a cut-off last word ("剪" of 剪映) may remain
}

// A short command said alone ("退出", "close") is the hardest take for Qwen3-ASR: cut tight by the VAD it came back as
// "贵出", "Clothes", "你好" or the vocabulary itself. Measured on a test Mac (bench/voice-exit/asr-short.js, 2026-12-25,
// 92 takes of nine exit words at two speeds): 50 heard as they were; with 0.3 s of silence around a take shorter than
// 1.5 s, 74; with the exit words also first in the model's vocabulary, 88, and no other phrase became an exit word.
export const EXIT_HOTWORDS = ["退出", "不用了", "停止", "关闭", "结束", "exit", "stop", "never mind", "close", "cancel"];

// What the model without the vocabulary writes for an exit word said alone (worker.js): "退出" as "跪出" or "贵出".
const MISHEARD = new Map([["跪出", "退出"], ["贵出", "退出"]]);
/** `text` with a known mishearing of an exit word, when it is the whole take, written as that word. */
export function plainExit(text) {
  const word = MISHEARD.get(String(text ?? "").replace(/[\s\p{P}]/gu, ""));
  return word ? `${word}。` : text;
}

/** `samples` (mono) with `lead` seconds of silence on each side when shorter than `min` seconds. */
export function padShort(samples, rate, lead = 0.3, min = 1.5) {
  if (samples.length >= rate * min) return samples;
  const pad = Math.round(rate * lead);
  const out = new Float32Array(Math.max(Math.round(rate * min), samples.length + pad * 2));
  out.set(samples, pad);
  return out;
}
