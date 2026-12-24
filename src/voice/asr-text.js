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
// of three or more vocabulary words and nothing else is that echo, not speech.
export function vocabularyEcho(text, hotwords) {
  const words = String(hotwords ?? "").split(",").map((w) => w.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (words.length < 3) return false;
  let rest = String(text ?? ""), found = 0;
  for (const w of words) { const parts = rest.split(w); found += parts.length - 1; rest = parts.join(" "); }
  return found >= 3 && rest.replace(/[\s\p{P}]/gu, "").length <= 2; // a cut-off last word ("剪" of 剪映) may remain
}
