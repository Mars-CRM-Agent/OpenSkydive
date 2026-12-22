// Official list prices per 1M tokens, read on the vendors' own pricing pages on 2026-12-20, and how
// the hosted Mars models bill. Change a row only with a new reading and its date.
export const READ_ON = "2026-12-20";
export const USD_CNY = 6.70; // Wise mid-market 6.7047 on 2026-12-20; Stripe settled 6.70 in the 2026-12-20 economics report

// currency, input (cache miss), cached input (cache hit), output (reasoning bills as output), source.
export const PRICES = {
  // DeepSeek: peak rate (UTC 01-04 and 06-10, Mon-Fri); off-peak is half. deepseek-flash = DeepSeek-V4.1-Flash-1214.
  "deepseek-flash": { cur: "CNY", input: 2, cached: 0.04, output: 8, offPeak: 0.5, source: "https://api-docs.deepseek.com/zh-cn/quick_start/pricing" },
  "gemini-3.5-flash-lite": { cur: "USD", input: 0.3, cached: 0.03, output: 2.5, source: "https://aistudio.google.com/docs/pricing" },
  "gemini-4-hydrogen": { cur: "USD", input: 1.5, cached: 0.075, output: 7.5, source: "https://aistudio.google.com/docs/pricing" },
  "gemini-4-neon": { cur: "USD", input: 3, cached: 0.15, output: 15, source: "https://aistudio.google.com/docs/pricing" },
  // Ark online inference, input tier [0, 1024]K. 2.2-turbo and 2.1-lite are listed for comparison (not activated on our key).
  "doubao-seed-2-1-pro-260915": { cur: "CNY", input: 6, cached: 1.2, output: 30, source: "https://docs.volcengine.com/docs/82379/1544106" },
  "doubao-seed-2-2-turbo-261215": { cur: "CNY", input: 3, cached: 0.15, output: 15, source: "https://docs.volcengine.com/docs/82379/1544106" },
  "doubao-seed-2-1-lite-260915": { cur: "CNY", input: 0.8, cached: 0.16, output: 2.7, source: "https://docs.volcengine.com/docs/82379/1544106" },
};

// Hosted Mars models: the upstream's official USD cost x MARKUP, CREDITS_PER_USD credits per dollar
// (Mars_agent mars-crm-commerce pricing.rs). Starter: CNY 12.9 / US$1.9 buys 300 credits since 2026-12-20T16:30Z
// (190 before; production GET /api/openskydive/plans read 2026-12-22), so CNY 10 = 233 credits.
export const MARKUP = 3;
export const CREDITS_PER_USD = 100;
export const STARTER = { cny: 12.9, usd: 1.9, credits: 300 };
export const CNY_PER_CREDIT = STARTER.cny / STARTER.credits;
export const CREDITS_PER_PLAN_USD = STARTER.credits / STARTER.usd; // what US$1 of the Starter plan buys
export const HOSTED = { ember: { name: "Mars-1.8 Ember", upstream: "gemini-3.5-flash-lite" }, flare: { name: "Mars-2.0 Flare", upstream: "gemini-4-hydrogen" }, blaze: { name: "Mars-2.0 Blaze", upstream: "gemini-4-neon" } };

// Cost of a usage sum {input, cached, output} in CNY at the model's list price.
// cachedAsFull: bill cached tokens at the input price (the hosted proxy did so until OPENSKYDIVE_CACHE_BILLING
// went on in production on 2026-12-21).
export function costCny(model, u, { cachedAsFull = false, offPeak = false } = {}) {
  const p = PRICES[model];
  if (!p || !u) return null;
  const cached = cachedAsFull ? 0 : Math.min(u.cached ?? 0, u.input ?? 0);
  const k = offPeak && p.offPeak ? p.offPeak : 1;
  const per = ((u.input - cached) * p.input + cached * p.cached + (u.output ?? 0) * p.output) / 1e6 * k;
  return p.cur === "USD" ? per * USD_CNY : per;
}

// Credits a hosted run debits: cached input at the cached rate (production since 2026-12-21); cachedAsFull
// gives the earlier full-price billing.
export function hostedCredits(model, u, { cachedAsFull = false } = {}) {
  const usd = costCny(model, u, { cachedAsFull }) / USD_CNY;
  return usd * MARKUP * CREDITS_PER_USD;
}
