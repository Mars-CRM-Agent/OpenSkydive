// The planner's voice settings (founder 2026-12-22: the user can say "换个声音", "说慢一点", "小声一点", "别说话了"
// and Mars changes them itself; the Mars Voice menu has a "Voice output" section to pick the voice directly).
// config.json `agent.voice` = {name, pace}: `name` is a Gemini Live prebuilt voice (generationConfig.speechConfig,
// honoured by Gemini Live on the user's key and by Mars-Live, whose relay keeps the client's generationConfig);
// `pace` (slow, normal, fast) is said to the model, since Live has no speaking-rate setting. Both apply from the
// next live session (the next task). Volume is the apps' own (voiceVolume, set through change_settings), and
// "stop talking" turns voice feedback off (speak_replies, voicecmd.js). Doubao Seed-Realtime keeps its own voice:
// only the pace reaches it.

/** Gemini Live's prebuilt voices with their style words (Gemini API speech generation docs, 2026-12). */
export const VOICES = {
  Zephyr: "Bright", Puck: "Upbeat", Charon: "Informative", Kore: "Firm", Fenrir: "Excitable", Leda: "Youthful",
  Orus: "Firm", Aoede: "Breezy", Callirrhoe: "Easy-going", Autonoe: "Bright", Enceladus: "Breathy", Iapetus: "Clear",
  Umbriel: "Easy-going", Algieba: "Smooth", Despina: "Smooth", Erinome: "Clear", Algenib: "Gravelly",
  Rasalgethi: "Informative", Laomedeia: "Upbeat", Achernar: "Soft", Alnilam: "Firm", Schedar: "Even",
  Gacrux: "Mature", Pulcherrima: "Forward", Achird: "Friendly", Zubenelgenubi: "Casual", Vindemiatrix: "Gentle",
  Sadachbia: "Lively", Sadaltager: "Knowledgeable", Sulafat: "Warm",
};
/** The voices the menus offer (female and male, measured 2026-12-22: Kore 261-267 Hz, Puck 124-142 Hz), first the model's own. */
export const MENU_VOICES = ["", "Kore", "Aoede", "Leda", "Zephyr", "Puck", "Charon", "Fenrir", "Orus"];
const FEMALE = new Set(["Kore", "Aoede", "Leda", "Zephyr"]);
export const PACES = ["slow", "normal", "fast"];

const PACE_NOTE = {
  slow: "Speak slowly and calmly, with short pauses between sentences.",
  fast: "Speak quickly: keep every sentence short and say it at a brisk pace.",
};

/** A canonical voice name ("kore" -> "Kore"), "" for the model's default, null when unknown. */
export function voiceName(v) {
  const s = String(v ?? "").trim();
  if (!s || /^(default|auto)$/i.test(s)) return "";
  return Object.keys(VOICES).find((n) => n.toLowerCase() === s.toLowerCase()) ?? null;
}

/** agent.voice as stored: {name?, pace?}, or null when both are the defaults. Throws on an unknown value. */
export function cleanVoice(v = {}) {
  const name = voiceName(v.name);
  if (name === null) throw new Error(`voice must be one of ${Object.keys(VOICES).join(", ")}, or default`);
  const pace = v.pace == null || v.pace === "" ? "normal" : String(v.pace);
  if (!PACES.includes(pace)) throw new Error(`pace must be one of ${PACES.join(", ")}`);
  const out = { ...(name && { name }), ...(pace !== "normal" && { pace }) };
  return Object.keys(out).length ? out : null;
}

/** The speechConfig for a Gemini Live setup, or nothing for the model's default voice. */
export const speechConfig = (voice) => (voice?.name ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.name } } } } : {});

/** The sentence about pace added to the voice note, "" at the normal pace. */
export const paceNote = (voice) => PACE_NOTE[voice?.pace] ?? "";

/** GET /agent/voice: the settings and what the menus offer. */
export function voiceState(settings = {}) {
  let voice = null;
  try { voice = cleanVoice(settings.voice ?? {}); } catch { /* a hand edit: show the defaults */ }
  return {
    name: voice?.name ?? "", pace: voice?.pace ?? "normal", paces: PACES,
    voices: MENU_VOICES.map((n) => ({ name: n, style: n ? VOICES[n] : "", gender: !n ? "" : FEMALE.has(n) ? "female" : "male" })),
    all: Object.keys(VOICES),
  };
}
