// The words of spoken feedback outside live video (tts.js, summary.js): the language follows the user's words (a
// Chinese instruction is answered in Chinese whatever the UI language), Traditional when the instruction is written in
// Traditional characters, and an answer is cut for speech (briefAnswer). Since 2026-12-24 nothing is said while a run
// starts or works (founder: "不停地说『好的好的』"); summary.js speaks one line when a stretch of work is done.

const ANSWER_MAX = 60; // CJK characters of the answer spoken (about 12 s); Latin text gets twice as many characters
const TRAD = /[開關這為們說話請幫裡後點時麼個來對發會還應該經過圖書寫訊號網頁圖檔錄視聽讀變體與從見計].*/;
const SIMP = /[开关这为们说话请帮里后点时么个来对发会还应该经过图书写讯号网页图档录视听读变体与从见计]/;

const LANGS = new Set(["zh-Hans", "zh-Hant", "en"]); // the languages spoken

export const hasCJK = (s) => /[\u3400-\u9fff]/.test(String(s ?? ""));

/** The language spoken back: the user's words decide; `fallback` (the app's) breaks ties on shared CJK or non-letter text. */
export function speechLang(text, fallback = "en") {
  const s = String(text ?? "");
  if (hasCJK(s)) {
    if (TRAD.test(s)) return "zh-Hant";
    if (fallback === "zh-Hant" && !SIMP.test(s)) return "zh-Hant";
    return "zh-Hans";
  }
  if (/[A-Za-z]/.test(s)) return "en";
  return LANGS.has(fallback) ? fallback : "en";
}

/** Normalize an app/UI language code to "zh-Hant", "zh-Hans", "en", or undefined. */
export function normalizeUiLang(raw) {
  const s = String(raw ?? "").trim().toLowerCase().replaceAll("_", "-");
  if (!s) return undefined;
  if (s.startsWith("zh-hant") || s.startsWith("zh-tw") || s.startsWith("zh-hk") || s.startsWith("zh-mo")) return "zh-Hant";
  if (s.startsWith("zh")) return "zh-Hans";
  if (s.startsWith("en")) return "en";
  return undefined;
}

/** Answer language for service-generated text: honors zh-Hant UI for any Chinese instruction (shared or Simplified CJK). */
export function answerLang(text, uiLang) {
  const ui = normalizeUiLang(uiLang);
  const lang = speechLang(text, ui);
  return ui === "zh-Hant" && lang === "zh-Hans" ? "zh-Hant" : lang;
}

/** {lang} of a run's words for its final event: the apps write the result card's own sentences in it, so a Chinese
 *  instruction gets an all-Chinese card whatever the interface language (v0.1.36 mixed them). null without letters. */
export const wordsLang = (words, uiLang) => (/[A-Za-z\u3400-\u9fff]/.test(String(words ?? "")) ? { lang: answerLang(words, uiLang) } : null);

/** The answer cut for speech: markdown and code dropped, the first sentences up to about ANSWER_MAX characters. A
 *  longer first sentence is finished (up to twice that): cut at a comma it sounds as if the voice broke off. */
export function briefAnswer(text) {
  let s = String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/[`*_#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.startsWith("Error: ")) s = s.slice(7);
  const max = hasCJK(s) ? ANSWER_MAX : ANSWER_MAX * 2;
  if (s.length <= max) return s;
  const sentences = s.match(/.+?(?:[。！？!?；;]|\.(?=\s|$)|$)/gu) ?? [s];
  let out = "";
  for (const part of sentences) {
    if (out && (out + part).length > max) break;
    out += part;
  }
  if (out.trim().length > max * 2) out = out.slice(0, max * 2).replace(/[，,、\s]+[^，,、\s]*$/u, "") + "…";
  return out.trim();
}
