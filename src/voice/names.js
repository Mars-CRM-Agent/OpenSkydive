// Built-in product words: app and website names that speech recognizers often mishear as common words
// ("打开 temu 后台" heard as "term", then "terminal"). They join the user's own vocabulary as recognizer
// phrases (Mars Voice, local models with hotwords) and as the intent rewrite's vocabulary, so a misheard
// name is spelled the way the user meant it before anything runs. The user's words come first: the
// recognizers keep at most 100 distinct words. "OpenSkydive" and "Mars" are left out: nobody opens them by
// voice. Mars Voice still hears "Open Calculator" as "Openskydive" with no phrase hint at all (main sends an
// empty list; ROG 2026-12-24, 8 of 8 takes on main and this branch), so that bias is not from this list.
export const BUILTIN_NAMES = [
  "Temu", "拼多多", "淘宝", "天猫", "京东", "抖音", "快手", "小红书", "微信", "企业微信", "钉钉", "飞书",
  "支付宝", "闲鱼", "美团", "饿了么", "哔哩哔哩", "B站", "知乎", "微博", "百度", "高德地图", "剪映", "豆包",
  "Shopee", "Lazada", "TikTok", "Amazon", "Shopify", "WhatsApp", "Telegram", "YouTube", "ChatGPT", "Gemini",
  "Excel", "Word", "PowerPoint", "Outlook", "Notion", "Figma", "Canva",
  "Microsoft Edge", "Edge", "Calculator", "Notepad", "Chrome", "Safari", "Finder", "TextEdit",
  "Pages", "Keynote", "Numbers", "QuickTime Player", "Shortcuts", "Reminders", "File Explorer",
];

const EXCLUDED_PHRASES = /^(openskydive|mars)$/i;

const MAX_WORDS = 100;

/** The user's terms followed by the built-in names, without repeats (case ignored), at most 100. */
export function withBuiltinNames(terms = []) {
  const seen = new Set();
  const out = [];
  for (const w of [...terms, ...BUILTIN_NAMES]) {
    const t = typeof w === "string" ? w.trim() : "";
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}

/**
 * The phrase list an on-device model gets: the user's words and the built-in names, as Mars Voice gets them.
 * Qwen3-ASR takes it as a text prompt and, on speech it cannot place, can write the whole list back out as the take;
 * the worker catches that and decodes the utterance again without hotwords (echo.js). Without the names the model
 * missed 5 more of 62 spoken app names on Windows (bench 2026-12-26). OPENSKYDIVE_LOCAL_BUILTIN_NAMES=0 sends the
 * user's own words only, for comparisons.
 */
export function localPhrases(phrases = "", env = process.env) {
  if (env.OPENSKYDIVE_LOCAL_BUILTIN_NAMES !== "0") return phrasesWithNames(phrases);
  const seen = new Set();
  return String(phrases ?? "").split(/[,，、\n]/).map((w) => w.trim())
    .filter((w) => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).slice(0, MAX_WORDS).join(",");
}

/** A comma-separated phrase list (the `phrases` query of /voice/stream) with built-in and installed app names added. */
export function phrasesWithNames(phrases = "", extra = []) {
  const appTerms = (Array.isArray(extra) ? extra : [])
    .map((w) => (typeof w === "string" ? w.trim() : ""))
    .filter((w) => w && w.length <= 32 && !EXCLUDED_PHRASES.test(w));
  return withBuiltinNames([...String(phrases ?? "").split(/[,，、\n]/), ...appTerms]).join(",");
}
