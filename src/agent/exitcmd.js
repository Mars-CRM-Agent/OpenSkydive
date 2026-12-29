// "Exit" said to the command bar ("退出", "不用了", "stop", "never mind"): answered here with a fixed word list, never
// a model, so it works with any planner (a live-video planner has no intent model at all), while a task runs, while
// spoken feedback plays and with the speaker muted. The app then stops the take, the task (and with it the live
// video and voice session), its own speech, and collapses the bar.
//   "voice": end this voice session and collapse the bar (the default meaning of every word below);
//   "app":   quit OpenSkydive, only when the user names it ("退出 OpenSkydive", "quit OpenSkydive").
// A take matches when the whole take is one of these phrases, when its last clause is, or when its first clause is
// and what follows is not a clear new user request (the microphone may hear another app's voice in the same take:
// "退出。我不能直接替你切换", ChatGPT's voice mode playing aloud). When a leading exit word is followed by a clear
// new request ("Stop, search for Tokyo instead.", "停，改成搜东京", "退出，先帮我保存"), it is not an exit and goes
// to the agent as a new instruction or steer; when ambiguous, it defaults to exit. A phrase with an object of its own
// ("退出 Safari", "关闭这个窗口") or inside a longer clause ("怎么退出登录", "退出前先帮我保存", "stop the music")
// is not an exit either.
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

// A clear new request following a leading stop/exit word ("Stop, search for Tokyo instead.", "停，改成搜东京"):
// positive match only, so another voice ("我不能直接替你切换", "I can't do that") or chitchat ("你好") still exits.
const CJK_LEAD = /^(?:那|还是|還是|先|直接|其实|其實|另外|不过|不過|但是|但|然后|然後|再|麻烦|麻煩|请你?|請你?|您|你)+/u;
const CJK_NEW_REQ = /^(?:(?:改成|换成|換成|改一下|改下|改回|改用|改搜|改查|改写|改寫|换一个|換一個|换个|換個|重新|重来|重來|重做)|(?:帮我|幫我|给我|給我|替我).+|(?:把[^\s]{1,8})?(?:搜|搜索|搜尋|查|查询|查詢|找|打开|打開|开启|開啟|启动|啟動|切到|切换|切換|保存|存一下|存盘|存盤|发送|發送|发给|發給|发一条|發一條|写|寫|记|記|点|點|按|输入|輸入|打字|复制|複製|粘贴|粘貼|删除|刪除|删掉|刪掉|关闭|關閉|关掉|關掉|播放|计算|計算|算一下|翻译|翻譯|总结|總結|看看|看一下|看下|读|讀|截屏|截图|截圖|拉大|放大|缩小|縮小|调大|調大|调小|調小|加上|加一个|加一個|设为|設為|设置|設置|改大|改小))/u;
const EN_LEAD = /^(?:(?:actually|wait|instead|no|please|just|now|first|can you|could you|would you|let s|lets|help me|go ahead and)\s+)+/;
const EN_NEW_VERB = /^(?:search|look up|find|open|launch|start|switch|change|replace|use|save|send|write|type|click|tap|press|scroll|close|quit|delete|remove|copy|paste|play|pause|check|show|tell|read|summarize|translate|calculate|compute|add|create|make|set|move|go|try|do|run|edit|fix|rename|download|upload|book|order|buy|call|email|message|reply|ask|explain|list|compare|filter|sort|redo|undo)\b/;

/** True when clauses after a leading exit word clearly state a new user request; false (exit) when ambiguous. */
function isNewRequest(rest) {
  return rest.some((clause) => {
    const latin = bare(clause);
    if (!latin) return false;
    if (/\binstead$/.test(latin)) return true;
    const en = latin.replace(EN_LEAD, "").trim();
    if (EN_NEW_VERB.test(en)) return true;
    const cjk = latin.replace(/\s+/g, "").replace(CJK_LEAD, "");
    return CJK_NEW_REQ.test(cjk);
  });
}

/**
 * "voice" (end this voice session, collapse the bar), "app" (quit OpenSkydive) or null (not an exit; the take goes
 * on to the intent check). Matches the whole take, its last clause, or its first clause unless followed by a clear
 * new user request.
 */
export function exitCommand(text) {
  const whole = clauseExit(text) ?? (EN_MISHEARD.test(forms(text).latin) ? "voice" : null);
  if (whole) return whole;
  const parts = clauses(text);
  if (parts.length < 2) return null;
  const tail = clauseExit(parts.at(-1));
  if (tail) return tail;
  const head = clauseExit(parts[0]);
  if (!head) return null;
  return isNewRequest(parts.slice(1)) ? null : head;
}
