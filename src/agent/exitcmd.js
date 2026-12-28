// "Exit" said to the command bar ("退出", "不用了", "stop", "never mind"): answered here with a fixed word list, never
// a model, so it works with any planner (a live-video planner has no intent model at all), while a task runs, while
// spoken feedback plays and with the speaker muted. The app then stops the take, the task (and with it the live
// video and voice session), its own speech, and collapses the bar.
//   "voice": end this voice session and collapse the bar (the default meaning of every word below);
//   "app":   quit OpenSkydive, only when the user names it ("退出 OpenSkydive", "quit OpenSkydive").
// A take matches when the whole take is one of these phrases, or when its last clause is (the microphone heard
// another voice first, or the user cancelled mid-sentence: "you can tap the end button, stop", "打开计算器，算了").
// A leading exit word followed by a new request ("Stop, search for Tokyo instead.", "停，改成搜东京") is not an exit:
// it goes to the agent as a new instruction or steer. A phrase with an object of its own ("退出 Safari", "关闭这个窗口")
// or inside a longer clause ("怎么退出登录", "退出前先帮我保存", "stop the music") is not an exit either.
import { bare } from "./voicecmd.js";

const POLITE_HEAD = /^(?:好了?|好的|行|那|ok|okay|嗯|请你?|你|麻烦你?|帮我|請你?|幫我)+/u;
const POLITE_WORDS = /(?:谢谢|謝謝|好了|就好)+$/u;
const POLITE_TAIL = /(?:吧|了|啊|啦|呀|吗|嘛|哈|谢谢|謝謝|好了|就好)+$/u;

// Verbs and phrases that end the voice session on their own (Simplified and Traditional Chinese).
const CJK_WORDS = "退出|退下|关闭|关掉|關閉|關掉|结束|結束|停止|停下|停|别听了|不听了|別聽了|不用了|不需要了|算了|再见|再見|拜拜|没事了|沒事了|就这样|就這樣|先这样|先這樣";
// What the verb may name and still mean this session: the voice mode, the conversation, the bar, the listening.
const CJK_TARGET = "(?:语音模式|語音模式|语音输入|語音輸入|语音对话|語音對話|对话|對話|聆听|聆聽|监听|監聽|听写|聽寫|命令栏|命令欄|输入栏|輸入欄)?";
const CJK_VOICE = new RegExp(`^(?:${CJK_WORDS})${CJK_TARGET}$`, "u");
// "退出语音" / "结束语音": "关闭语音" and "停止语音" stay the voice-feedback switch (voicecmd.js), checked first.
const CJK_VOICE_WORD = /^(?:退出|结束|結束)(?:语音|語音)$/u;
// Speech engines also write the name as "opens skydive" (Mars Voice, 2026-12-25 bench).
const APP_NAMES = "openskydive|open sky dive|opensky dive|open skydive|opens skydive|opens sky dive|skydive|sky dive";
const CJK_APP = new RegExp(`^(?:退出|关闭|关掉|關閉|關掉|结束|結束)(?:${APP_NAMES.replace(/ /g, "")}|整个应用|整個應用|整个程序|整個程式)(?:应用|應用|程序|程式|app)?$`, "u");

const EN_HEAD = /^(?:(?:ok|okay|alright|all right|hey|please|no|just|ok then|okay then)\s+)+/;
const EN_TAIL = /(?:\s+(?:please|now|thanks|thank you|then|for now))+$/;
const EN_VOICE = /^(?:exit|quit|stop|close|cancel|never ?mind|forget it|that s all|that s it|i m done|we re done|goodbye|bye|bye bye|stop listening|stop it|close it|exit voice|quit voice|close (?:the )?(?:bar|voice|voice mode)|exit (?:the )?voice mode|end (?:the )?(?:voice|voice mode|conversation|session))$/;
// What Mars Voice writes for "exit please" said alone ("exodus please", 2 of 3 takes on the 2026-12-25 bench). Only a
// whole take counts, never a clause of a longer one, so "play Exodus" or a talk about the book stays a task.
const EN_MISHEARD = /^exodus$/;
const EN_APP = new RegExp(`^(?:exit|quit|close|shut down) (?:${APP_NAMES})(?: app)?$`);

/** One clause, in the forms the patterns read: Latin words with single spaces; CJK without spaces, with and without
 * a trailing particle ("算了" must keep its 了, "退出吧" loses its 吧). */
function forms(clause) {
  const latin = bare(clause).replace(EN_HEAD, "").replace(EN_TAIL, "").trim();
  const head = bare(clause).replace(/\s+/g, "").replace(POLITE_HEAD, "");
  return { latin, cjk: [head, head.replace(POLITE_WORDS, ""), head.replace(POLITE_TAIL, "")].filter(Boolean) };
}

/** "voice", "app" or null for one clause. */
function clauseExit(clause) {
  const { latin, cjk } = forms(clause);
  if (EN_APP.test(latin) || cjk.some((c) => CJK_APP.test(c))) return "app";
  if (EN_VOICE.test(latin) || cjk.some((c) => CJK_VOICE.test(c) || CJK_VOICE_WORD.test(c))) return "voice";
  return null;
}

/** Splits a take at sentence and clause punctuation; empty pieces are dropped. */
export function clauses(text) {
  return String(text ?? "").split(/[，,。.!！?？；;、\n]+/u).map((c) => c.trim()).filter(Boolean);
}

/** The whole take is exit words and nothing else ("退出", "不用了。"): a no to an open payment question (consent/phrase.js). */
export function onlyExit(text) {
  const parts = clauses(text);
  return parts.length > 0 && parts.every((c) => clauseExit(c));
}

/**
 * "voice" (end this voice session, collapse the bar), "app" (quit OpenSkydive) or null (not an exit; the take goes
 * on to the intent check). The whole take, else its last clause, must be an exit phrase on its own.
 */
export function exitCommand(text) {
  const whole = clauseExit(text) ?? (EN_MISHEARD.test(forms(text).latin) ? "voice" : null);
  if (whole) return whole;
  const parts = clauses(text);
  if (parts.length < 2) return null;
  return clauseExit(parts.at(-1));
}
