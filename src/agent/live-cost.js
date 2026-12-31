// What a Mars-Live generation costs in plan credits, from the usageMetadata the account's relay passes on: the
// relay's own rule (Mars_CRM live_relay/meter.rs usage_of: official per-modality price per million tokens, the
// whole prompt priced each generation) times the billing markup (x3, 100 credits per US dollar). For the log and
// the cost bench only; the account debits its own figure.
const RATES = { text_in: 0.75, audio_in: 3.0, image_in: 1.0, text_out: 4.5, audio_out: 12.0 };
const MARKUP = 3, CREDITS_PER_USD = 100;
const n = (v) => Math.max(0, Number(v) || 0);

function priced(details, total, rate, rest) {
  let listed = 0, usd = 0;
  for (const d of Array.isArray(details) ? details : []) { const t = n(d?.tokenCount); listed += t; usd += t * rate(d?.modality ?? ""); }
  return usd + Math.max(0, total - listed) * rest;
}

/** { input, output, credits } of one usageMetadata, or null when it counts nothing. */
export function liveCredits(meta) {
  const prompt = n(meta?.promptTokenCount), response = n(meta?.responseTokenCount), thoughts = n(meta?.thoughtsTokenCount), tool = n(meta?.toolUsePromptTokenCount);
  if (prompt + response + thoughts + tool <= 0) return null;
  const inRate = (m) => (m === "TEXT" ? RATES.text_in : m === "IMAGE" || m === "VIDEO" ? RATES.image_in : RATES.audio_in);
  const outRate = (m) => (m === "TEXT" ? RATES.text_out : RATES.audio_out);
  const usd = (priced(meta.promptTokensDetails, prompt, inRate, RATES.audio_in) + tool * RATES.text_in
    + priced(meta.responseTokensDetails, response, outRate, RATES.audio_out) + thoughts * RATES.text_out) / 1e6;
  return { input: prompt + tool, output: response + thoughts, credits: +(usd * MARKUP * CREDITS_PER_USD).toFixed(3) };
}
