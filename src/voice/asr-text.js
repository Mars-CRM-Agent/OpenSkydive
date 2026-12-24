// Qwen3-ASR's raw output carries its own framing, "language Chinese<asr_text>退出。"; the language part is sometimes
// hallucinated ("语言类型人类<asr_text>退出。", seen on a test Mac, 2026-12-24). Only the words after the last
// <asr_text> are what was said: with the prefix left on, "退出" no longer matched the exit words (exitcmd.js).
export function asrText(raw) {
  const s = String(raw ?? "");
  const at = s.lastIndexOf("<asr_text>");
  return (at >= 0 ? s.slice(at + "<asr_text>".length) : s).replace(/<\/?[a-z_]+>/gi, "").trim();
}
