// The voice OpenSkydive speaks in (founder 2026-12-22: "通过对话切换自己的声音，逻辑和 Mars 一样"; never a system voice;
// 2026-12-23: Gemini by default, Doubao only as the worst case). One catalog serves the agent's tool, GET/POST
// /agent/voice and the Settings > Voice picker: every voice has an id, names in English, Simplified and Traditional
// Chinese, a gender, a provider and a style. Ids and names are Mars Live's (Mars_CRM screen_live/catalog.json); the
// account's server lists the voices it offers at GET /api/openskydive/v1/speech/voices (the region's Gemini voices;
// Doubao voices only where no Gemini voice is offered, mainland China), and refreshCatalog() takes that list.
// config.json `agent.voice` = {name, pace}: `name` is a catalog id, none for the default. Without live video the voice
// speaks through the account's speech route (tts.js), which falls back to a Doubao voice of the same gender only when
// Gemini fails. With live video the planner speaks itself: Gemini Live (and Mars-Live, whose relay keeps the client's
// generationConfig) takes a Gemini voice through speechConfig, Doubao Seed-Realtime a Doubao voice through its
// realtime speaker; a voice of the other provider leaves the live model on its own default. `pace` (slow, normal,
// fast) is said to the model. "stop talking" turns voice feedback off (speak_replies, voicecmd.js).

const three = (en, hans, hant = hans) => ({ en, "zh-Hans": hans, "zh-Hant": hant });
const v = (id, provider, gender, upstream, name, style, realtime) => ({ id, provider, gender, upstream, name, style, ...(realtime && { realtime }) });
/** Every voice this build knows: the Gemini voices, then the Doubao ones (speech synthesis 2.0 and realtime speakers). */
export const CATALOG = [
  v("aurora", "gemini", "female", "Kore", three("Aurora", "极光", "極光"), three("Calm", "沉稳", "沉穩")),
  v("willow", "gemini", "female", "Aoede", three("Willow", "轻柳", "輕柳"), three("Gentle", "轻柔", "輕柔")),
  v("lumen", "gemini", "female", "Leda", three("Lumen", "微光"), three("Youthful", "年轻", "年輕")),
  v("iris", "gemini", "female", "Zephyr", three("Iris", "鸢尾", "鳶尾"), three("Bright", "明亮")),
  v("river", "gemini", "male", "Puck", three("River", "溪流"), three("Lively", "活泼", "活潑")),
  v("atlas", "gemini", "male", "Charon", three("Atlas", "寰宇"), three("Thoughtful", "知性")),
  v("spark", "gemini", "male", "Fenrir", three("Spark", "星火"), three("Warm", "热情", "熱情")),
  v("cedar", "gemini", "male", "Orus", three("Cedar", "雪松"), three("Steady", "稳重", "穩重")),
  v("qinglan", "doubao", "female", "zh_female_vv_uranus_bigtts", three("Clear Mist", "晴岚", "晴嵐"), three("Vivid", "灵动", "靈動"), "zh_female_vv_jupiter_bigtts"),
  v("liuyu", "doubao", "female", "zh_female_xiaohe_uranus_bigtts", three("Willow Whisper", "柳语", "柳語"), three("Tender", "温柔", "溫柔"), "zh_female_xiaohe_jupiter_bigtts"),
  v("qingchuan", "doubao", "female", "zh_female_shuangkuaisisi_uranus_bigtts", three("Sunlit River", "晴川"), three("Breezy", "爽朗")),
  v("yuanshan", "doubao", "male", "zh_male_m191_uranus_bigtts", three("Distant Mountain", "远山", "遠山"), three("Magnetic", "磁性"), "zh_male_yunzhou_jupiter_bigtts"),
  v("chenguang", "doubao", "male", "zh_male_taocheng_uranus_bigtts", three("Morning Light", "晨光"), three("Sunny", "阳光", "陽光"), "zh_male_xiaotian_jupiter_bigtts"),
  v("songyan", "doubao", "male", "zh_male_ruyaqingnian_uranus_bigtts", three("Pine Mist", "松烟", "松煙"), three("Refined", "儒雅")),
  // The HTTP front's own voice (fork 2027-01-01): VoxCPM2 on the Mac Studio, one fixed voice (CON-004 of
  // the voice-api spec). Recorded so voiceOf()/speechVoice() resolve it when agent.voice.name names it;
  // it is not in the offered list, so the picker is unchanged while no ttsUrl is set.
  v("studio", "http", "male", "studio", three("Studio", "工作室"), three("Local", "本地")),
];
const GEMINI = CATALOG.filter((x) => x.provider === "gemini").map((x) => x.id);
/** The ids the account's server offers, in its order, and its default; Gemini until the server says otherwise. */
const offer = { ids: GEMINI, default: "aurora" };
export const offered = () => offer.ids.map(voiceOf).filter(Boolean);
export const defaultVoice = () => offer.default;

export const PACES = ["slow", "normal", "fast"];
const PACE_NOTE = {
  slow: "Speak slowly and calmly, with short pauses between sentences.",
  fast: "Speak quickly: keep every sentence short and say it at a brisk pace.",
};
const GENDER = { male: /^(male|man|boy|男|男声|男聲|男生|男的)$/i, female: /^(female|woman|girl|女|女声|女聲|女生|女的)$/i };

/** The catalog entry of an id, or of a voice stored before the catalog (a Gemini speaker such as "Kore"). */
export function voiceOf(id) {
  const s = String(id ?? "").trim().toLowerCase();
  return s ? CATALOG.find((x) => x.id === s) ?? CATALOG.find((x) => x.upstream.toLowerCase() === s) ?? null : null;
}

/**
 * A catalog id for what the user or the model named: an id, a name in any language ("极光", "Atlas", "雪松的声音"),
 * a Gemini speaker ("Kore", as stored before the catalog), or a gender ("男声", "male": another offered voice of that
 * gender than `current`). "" for the default voice, null when no offered voice matches.
 */
export function voiceName(raw, current = "") {
  const s = String(raw ?? "").trim().replace(/(的)?(声音|聲音|voice)$/i, "").trim();
  if (!s || /^(default|auto|默认|默認)$/i.test(s)) return "";
  const pool = offered();
  const low = s.toLowerCase();
  const hit = pool.find((x) => x.id === low || x.upstream.toLowerCase() === low || Object.values(x.name).some((n) => n.toLowerCase() === low));
  if (hit) return hit.id;
  const gender = Object.keys(GENDER).find((g) => GENDER[g].test(s));
  if (!gender) return null;
  const now = voiceOf(current)?.id ?? defaultVoice();
  const same = pool.filter((x) => x.gender === gender);
  return (same.find((x) => x.id !== now) ?? same[0] ?? { id: null }).id;
}

/** agent.voice as stored: {name?, pace?}, or null when both are the defaults. Throws on an unknown value. */
export function cleanVoice(v = {}, current = "") {
  const name = voiceName(v.name, current);
  if (name === null) throw new Error(`voice must be one of ${offered().map((x) => `${x.id} (${x.name["zh-Hans"]})`).join(", ")}, male, female or default`);
  const pace = v.pace == null || v.pace === "" ? "normal" : String(v.pace);
  if (!PACES.includes(pace)) throw new Error(`pace must be one of ${PACES.join(", ")}`);
  const out = { ...(name && { name }), ...(pace !== "normal" && { pace }) };
  return Object.keys(out).length ? out : null;
}

/** "极光（女声，Gemini，沉稳）" or "Aurora (female, Gemini, calm)"; the default voice for none. */
export function describeVoice(id, zh = true) {
  const x = voiceOf(id) ?? voiceOf(defaultVoice());
  const lang = zh ? "zh-Hans" : "en";
  const gender = zh ? (x.gender === "male" ? "男声" : "女声") : x.gender;
  const provider = x.provider === "doubao" ? (zh ? "豆包" : "Doubao") : "Gemini";
  return zh ? `${x.name[lang]}（${gender}，${provider}，${x.style[lang]}）` : `${x.name[lang]} (${gender}, ${provider}, ${x.style[lang].toLowerCase()})`;
}

/** The speechConfig for a Gemini Live setup: the picked (else the default) voice's speaker when it is a Gemini voice,
 * else nothing (the model's own default). */
export function speechConfig(voice) {
  const x = voiceOf(voice?.name) ?? voiceOf(defaultVoice());
  return x?.provider === "gemini" ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: x.upstream } } } } : {};
}

/** The Doubao realtime speaker of a Doubao voice, else null (the planner's default). */
export const realtimeSpeaker = (voice) => voiceOf(voice?.name)?.realtime ?? null;

/** The voice the account's speech route takes: the picked catalog id, else the offered default (what the apps show). */
export const speechVoice = (voice) => voiceOf(voice?.name)?.id ?? defaultVoice();

/** The sentence about pace added to the voice note, "" at the normal pace. */
export const paceNote = (voice) => PACE_NOTE[voice?.pace] ?? "";

/** GET /agent/voice: the voice in use (the default when none was picked) and the voices the apps list. */
export function voiceState(settings = {}) {
  let voice = null;
  try { voice = cleanVoice(settings.voice ?? {}); } catch { /* a hand edit: show the defaults */ }
  const name = voiceOf(voice?.name)?.id ?? defaultVoice();
  return {
    name, default: defaultVoice(), pace: voice?.pace ?? "normal", paces: PACES,
    voices: offered().map((x) => ({ name: x.id, label: x.name, style: x.style, gender: x.gender, provider: x.provider })),
  };
}

let refreshed = 0;
/** Takes the server's offer (which voices, their names, the default) at most once an hour; `force` reads it now. */
export async function refreshCatalog(api, fetchImpl = globalThis.fetch, { force = false } = {}) {
  if (!api || (!force && Date.now() - refreshed < 3_600_000)) return;
  refreshed = Date.now();
  try {
    const r = await fetchImpl(new URL("/api/openskydive/v1/speech/voices", api), { signal: AbortSignal.timeout(5000) });
    const body = r.ok ? await r.json() : null;
    const ids = [];
    for (const s of Array.isArray(body?.voices) ? body.voices : []) {
      if (typeof s?.id !== "string" || !/^[a-z0-9_-]+$/.test(s.id)) continue;
      // A voice this build does not list yet joins with the server's names and style (no realtime speaker).
      let x = voiceOf(s.id);
      if (!x && !["male", "female"].includes(s.gender)) continue;
      if (!x) { x = v(s.id, s.provider === "doubao" ? "doubao" : "gemini", s.gender, s.id, three(s.id, s.id), three("", "")); CATALOG.push(x); }
      ids.push(x.id);
      const n = s.names ?? {}, d = s.descriptions ?? {};
      const style = (t) => (typeof t === "string" ? t.split(" · ")[0] : undefined); // "沉稳 · 女声" -> "沉稳"
      x.name = { en: n.en ?? x.name.en, "zh-Hans": n["zh-CN"] ?? x.name["zh-Hans"], "zh-Hant": n["zh-TW"] ?? x.name["zh-Hant"] };
      x.style = { en: style(d.en) ?? x.style.en, "zh-Hans": style(d["zh-CN"]) ?? x.style["zh-Hans"], "zh-Hant": style(d["zh-TW"]) ?? x.style["zh-Hant"] };
    }
    if (ids.length) Object.assign(offer, { ids, default: ids.includes(body.default) ? body.default : ids[0] });
  } catch { /* offline: the last offer stands */ }
}
