// Mainland China voice rule (contract §3, our item 4): a bar opened with region "CN" never uses Google for speech
// recognition or spoken output. On this side that means: no Gemini Live and no Mars-Live (a Gemini Live session the
// Mars server relays) as the planner, and no Gemini TTS lines (runner.js sets speak false). Doubao Seed-Realtime
// speaks with its own voice. When the allowed route cannot connect, the run fails with an error; nothing falls back.
export const REGIONS = ["CN", "intl"];

/** True for a realtime planner whose audio goes through Google (Gemini Live directly, or Mars-Live). */
export const googleRealtime = (p) => !!p?.realtime && p.realtime !== "doubao";

export function checkRegion(region) {
  if (region === undefined || region === null || region === "") return { error: "region_required", message: 'region is required: "CN" or "intl"' };
  if (!REGIONS.includes(region)) return { error: "invalid_body", message: 'region must be "CN" or "intl"' };
  return null;
}
