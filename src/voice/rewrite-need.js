// Does a push-to-talk take need the rewrite model? A push-to-talk take is meant for the agent, so the intent call
// is only there to fix misheard words. Measured on the ROG (2026-12-23, 10 takes x 5): every misheard word was
// Latin (temu -> Tim, Edge -> h, Shopee -> shoppie, "Open Calculator" -> OpenSkydive); the pure Chinese takes were
// heard right and the rewrite returned them unchanged, at 1.4 to 6.9 s and one billed call each. So a take is
// rewritten when it has Latin letters, or a Chinese stretch one character away from a Chinese vocabulary term
// of three or more characters (拼多朵 for 拼多多; a two-character term is too close to common words: 天猫 / 天气);
// anything else goes as heard, with no model call.
const LATIN = /[A-Za-z]/;
const CJK = /^[\u3400-\u9fff]+$/;

/** Chinese stretches of `text` that differ from `term` (same length) in exactly one character. */
function nearMiss(text, term) {
  for (let i = 0; i + term.length <= text.length; i++) {
    let diff = 0;
    for (let k = 0; k < term.length && diff < 2; k++) if (text[i + k] !== term[k]) diff++;
    if (diff === 1 && CJK.test(text.slice(i, i + term.length))) return true;
  }
  return false;
}

/** true when `text` should go through the rewrite model; `vocabulary`: the user's terms and the built-in names. */
export function needsRewrite(text, vocabulary = []) {
  const t = String(text ?? "");
  if (LATIN.test(t)) return true;
  return vocabulary.some((w) => typeof w === "string" && w.length >= 3 && CJK.test(w) && !t.includes(w) && nearMiss(t, w));
}
