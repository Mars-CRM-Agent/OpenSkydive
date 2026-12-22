// The voice OpenSkydive speaks in (founder 2026-12-22: "通过对话切换自己的声音，逻辑和 Mars 一样"; never a system voice).
// One catalog serves the agent's tool, GET/POST /agent/voice and the Settings > Voice picker: every voice has an id,
// names in English, Simplified and Traditional Chinese, a gender, a provider (Gemini or Doubao) and a style. Ids and
// names are Mars Live's (Mars_CRM screen_live/catalog.json), and the account's server lists the same catalog at
// GET /api/openskydive/v1/speech/voices; refreshCatalog() takes that list when it is reachable.
// config.json `agent.voice` = {name, pace}: `name` is a catalog id. Without live video the voice speaks through the
// account's speech route (tts.js) in that voice. With live video the planner speaks itself: Gemini Live (and
// Mars-Live, whose relay keeps the client's generationConfig) takes a Gemini voice through speechConfig, Doubao
// Seed-Realtime a Doubao voice through its realtime speaker; a voice of the other provider leaves the live model on
// its own default. `pace` (slow, normal, fast) is said to the model. Volume is the apps' own (voiceVolume), and
// "stop talking" turns voice feedback off (speak_replies, voicecmd.js).

const v = (id, provider, gender, upstream, name, style, realtime) => ({ id, provider, gender, upstream, name, style, ...(realtime && { realtime }) });
const en = (n) => ({ en: n, "zh-Hans": n, "zh-Hant": n });
/** The catalog, first the Gemini voices, then the Doubao ones (speech synthesis 2.0 and realtime speakers). */
export const CATALOG = [
  v("aurora", "gemini", "female", "Kore", en("Aurora"), { en: "Calm", "zh-Hans": "沉稳", "zh-Hant": "沉穩" }),
  v("willow", "gemini", "female", "Aoede", en("Willow"), { en: "Gentle", "zh-Hans": "轻柔", "zh-Hant": "輕柔" }),
  v("lumen", "gemini", "female", "Leda", en("Lumen"), { en: "Youthful", "zh-Hans": "年轻", "zh-Hant": "年輕" }),
  v("iris", "gemini", "female", "Zephyr", en("Iris"), { en: "Bright", "zh-Hans": "明亮", "zh-Hant": "明亮" }),
  v("river", "gemini", "male", "Puck", en("River"), { en: "Lively", "zh-Hans": "活泼", "zh-Hant": "活潑" }),
  v("atlas", "gemini", "male", "Charon", en("Atlas"), { en: "Thoughtful", "zh-Hans": "知性", "zh-Hant": "知性" }),
  v("spark", "gemini", "male", "Fenrir", en("Spark"), { en: "Warm", "zh-Hans": "热情", "zh-Hant": "熱情" }),
  v("cedar", "gemini", "male", "Orus", en("Cedar"), { en: "Steady", "zh-Hans": "稳重", "zh-Hant": "穩重" }),
  v("qinglan", "doubao", "female", "zh_female_vv_uranus_bigtts", { en: "Qinglan", "zh-Hans": "晴岚", "zh-Hant": "晴嵐" }, { en: "Vivid", "zh-Hans": "灵动", "zh-Hant": "靈動" }, "zh_female_vv_jupiter_bigtts"),
  v("liuyu", "doubao", "female", "zh_female_xiaohe_uranus_bigtts", { en: "Liuyu", "zh-Hans": "柳语", "zh-Hant": "柳語" }, { en: "Tender", "zh-Hans": "温柔", "zh-Hant": "溫柔" }, "zh_female_xiaohe_jupiter_bigtts"),
  v("qingchuan", "doubao", "female", "zh_female_shuangkuaisisi_uranus_bigtts", { en: "Qingchuan", "zh-Hans": "晴川", "zh-Hant": "晴川" }, { en: "Breezy", "zh-Hans": "爽朗", "zh-Hant": "爽朗" }),
  v("yuanshan", "doubao", "male", "zh_male_m191_uranus_bigtts", { en: "Yuanshan", "zh-Hans": "远山", "zh-Hant": "遠山" }, { en: "Resonant", "zh-Hans": "磁性", "zh-Hant": "磁性" }, "zh_male_yunzhou_jupiter_bigtts"),
  v("chenguang", "doubao", "male", "zh_male_taocheng_uranus_bigtts", { en: "Chenguang", "zh-Hans": "晨光", "zh-Hant": "晨光" }, { en: "Sunny", "zh-Hans": "阳光", "zh-Hant": "陽光" }, "zh_male_xiaotian_jupiter_bigtts"),
];
export const PACES = ["slow", "normal", "fast"];
const PACE_NOTE = {
  slow: "Speak slowly and calmly, with short pauses between sentences.",
  fast: "Speak quickly: keep every sentence short and say it at a brisk pace.",
};
const GENDER = { male: /^(male|man|boy|男|男声|男聲|男生)$/i, female: /^(female|woman|girl|女|女声|女聲|女生)$/i };

/** The catalog entry of an id, or of a voice stored before the catalog (a Gemini speaker such as "Kore"). */
export const voiceOf = (id) => CATALOG.find((x) => x.id === id) ?? CATALOG.find((x) => x.upstream === id) ?? null;

/**
 * A catalog id for what the user or the model named: an id, a name in any language ("远山", "Atlas"), a Gemini
 * speaker ("Kore", as stored before the catalog), or a gender ("男声", "male": a voice of that gender other than
 * `current`, preferring `current`'s provider). "" for the default voice, null when nothing matches.
 */
export function voiceName(raw, current = "") {
  const s = String(raw ?? "").trim();
  if (!s || /^(default|auto|默认|默認)$/i.test(s)) return "";
  const low = s.toLowerCase();
  const hit = CATALOG.find((x) => x.id === low || x.upstream.toLowerCase() === low || Object.values(x.name).some((n) => n.toLowerCase() === low));
  if (hit) return hit.id;
  const gender = Object.keys(GENDER).find((g) => GENDER[g].test(s));
  if (!gender) return null;
  const now = voiceOf(current);
  const pool = CATALOG.filter((x) => x.gender === gender && x.id !== current);
  return (pool.find((x) => x.provider === (now?.provider ?? "gemini")) ?? pool[0]).id;
}

/** agent.voice as stored: {name?, pace?}, or null when both are the defaults. Throws on an unknown value. */
export function cleanVoice(v = {}, current = "") {
  const name = voiceName(v.name, current);
  if (name === null) throw new Error(`voice must be one of ${CATALOG.map((x) => x.id).join(", ")}, male, female or default`);
  const pace = v.pace == null || v.pace === "" ? "normal" : String(v.pace);
  if (!PACES.includes(pace)) throw new Error(`pace must be one of ${PACES.join(", ")}`);
  const out = { ...(name && { name }), ...(pace !== "normal" && { pace }) };
  return Object.keys(out).length ? out : null;
}

/** "远山 (male, Doubao, resonant)" in the language the user speaks; "the default voice" for none. */
export function describeVoice(id, zh = true) {
  const x = voiceOf(id);
  if (!x) return zh ? "默认声音（女声，Gemini）" : "the default voice (female, Gemini)";
  const lang = zh ? "zh-Hans" : "en";
  const gender = zh ? (x.gender === "male" ? "男声" : "女声") : x.gender;
  return `${x.name[lang]} (${gender}, ${x.provider === "doubao" ? (zh ? "豆包" : "Doubao") : "Gemini"}, ${x.style[lang]})`;
}

/** The speechConfig for a Gemini Live setup: a Gemini voice's speaker, else nothing (the model's default). */
export function speechConfig(voice) {
  const x = voiceOf(voice?.name);
  return x?.provider === "gemini" ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: x.upstream } } } } : {};
}

/** The Doubao realtime speaker of a Doubao voice, else null (the planner's default). */
export const realtimeSpeaker = (voice) => voiceOf(voice?.name)?.realtime ?? null;

/** The speaker the account's speech route takes: the catalog id ("" for the default). */
export const speechVoice = (voice) => voiceOf(voice?.name)?.id ?? "";

/** The sentence about pace added to the voice note, "" at the normal pace. */
export const paceNote = (voice) => PACE_NOTE[voice?.pace] ?? "";

/** GET /agent/voice: the voice in use and the catalog the menus and the Settings picker show. */
export function voiceState(settings = {}) {
  let voice = null;
  try { voice = cleanVoice(settings.voice ?? {}); } catch { /* a hand edit: show the defaults */ }
  return {
    name: voice?.name ?? "", pace: voice?.pace ?? "normal", paces: PACES,
    voices: [{ name: "", label: {}, style: {}, gender: "female", provider: "gemini" },
      ...CATALOG.map((x) => ({ name: x.id, label: x.name, style: x.style, gender: x.gender, provider: x.provider }))],
  };
}

let refreshed = 0;
/** Takes the server's catalog (names and styles of voices this build knows) at most once an hour. */
export async function refreshCatalog(api, fetchImpl = globalThis.fetch) {
  if (!api || Date.now() - refreshed < 3_600_000) return;
  refreshed = Date.now();
  try {
    const r = await fetchImpl(new URL("/api/openskydive/v1/speech/voices", api), { signal: AbortSignal.timeout(5000) });
    const list = r.ok ? (await r.json())?.voices : null;
    for (const s of Array.isArray(list) ? list : []) {
      const x = voiceOf(s?.id);
      if (!x || !s.name || !s.style) continue;
      x.name = { en: s.name.en ?? x.name.en, "zh-Hans": s.name["zh-CN"] ?? x.name["zh-Hans"], "zh-Hant": s.name["zh-TW"] ?? x.name["zh-Hant"] };
      x.style = { en: s.style.en ?? x.style.en, "zh-Hans": s.style["zh-CN"] ?? x.style["zh-Hans"], "zh-Hant": s.style["zh-TW"] ?? x.style["zh-Hant"] };
    }
  } catch { /* offline: the built-in catalog stands */ }
}
