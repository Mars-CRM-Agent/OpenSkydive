// What a spoken answer says, read from its words. A live planner's voice is the user's feedback (voiceout.js), and it
// should report only the result, without acknowledgements or chatter; these checks keep it to the result:
//   ack(text)          the answer opens with an acknowledgement or a pleasantry ("好的，", "没问题，", "抱歉，", "OK,")
//   offerAt(text)      where a closing offer starts ("还需要我做点什么吗？", "您还有其他吩咐吗？", "anything else?")
//   tidy(text)         the answer without both
//   falseClaim(text, okTools)  the answer says a thing was done (marked, brought forward, voice changed, cleared) while
//                      no tool that does it succeeded in the run (a live run said it had marked the screen again
//                      after only an observe call, then that it could not mark the screen)
//   similar(a, b)      the share of the shorter answer's units the longer one repeats in order (a check turn's second answer)
//   lcs(a, b)          the longest common subsequence of two unit lists (also the echo check, voicecmd.js)

/** Units compared: CJK characters one by one, Latin words and numbers whole, lowercase. */
export const unitsOf = (text) => String(text ?? "").toLowerCase().normalize("NFKC").match(/[\u3400-\u9fff]|[a-z0-9]+/g) ?? [];

/** Length of the longest common subsequence of two unit lists. */
export function lcs(a, b) {
  if (!a.length || !b.length) return 0;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  return prev[b.length];
}

/** How much of the shorter text the longer one says again, in order: 0 to 1. */
export function similar(a, b) {
  const x = unitsOf(a), y = unitsOf(b);
  const n = Math.min(x.length, y.length);
  return n ? lcs(x, y) / n : 0;
}

// An opening that only acknowledges or apologises, then punctuation (or straight into the answer: "好的这就为您…").
const ACK_WORD = "好的呢|好的|好嘞|好滴|好啊|好|行|嗯|没问题|沒問題|当然可以|當然可以|当然|當然|收到|明白了|明白|了解|很抱歉|抱歉|对不起|對不起|不好意思|" +
  "ok(?:ay)?|sure|alright|all right|got it|certainly|of course|no problem|i'?m sorry|i am sorry|sorry";
const ACK = new RegExp(`^\\s*(?:(?:${ACK_WORD})(?:[，,。.!！、~～\\s]+|(?=[我已这這正马馬为為帮幫现現]))\\s*)+`, "iu");
/** The acknowledgement the answer opens with ("好的，"), or "". */
export const ack = (text) => ACK.exec(String(text ?? ""))?.[0] ?? "";

// A closing offer or a question back that asks for nothing the task needs.
const OFFERS = [
  /(?:还|還)(?:有|需要)(?:什么|什麼|其他|其它|别的|別的|甚麼)/u,
  /需要我(?:再|还|還)?(?:做|执行|執行|帮|幫|干|幹|进行|進行)/u,
  /告诉我.{0,16}?(?:做|干|幹|执行|執行)(?:什么|什麼|啥|甚麼|些什么)/u,
  /有(?:什么|什麼)(?:可以|能|需要)?(?:帮|幫)/u,
  /吩咐/u,
  /\b(?:anything else|what else|what would you like|what do you want me to do|let me know (?:if|what)|how (?:else )?can i help|is there anything)\b/i,
];
const CLAUSE = /[^，,。.!！?？；;]+[，,。.!！?？；;]*/gu;

/** The index where a closing offer starts, after the first clause; -1 when there is none. */
export function offerAt(text) {
  const s = String(text ?? "");
  let m, first = true;
  CLAUSE.lastIndex = 0;
  while ((m = CLAUSE.exec(s))) {
    if (!first && OFFERS.some((re) => re.test(m[0]))) return m.index;
    if (m[0].trim()) first = false;
  }
  return -1;
}

/** The answer without its opening acknowledgement and its closing offer. */
export function tidy(text) {
  let s = String(text ?? "").trim();
  s = s.slice(ack(s).length);
  const at = offerAt(s);
  if (at >= 0) s = s.slice(0, at);
  return s.replace(/[，,、；;\s]+$/u, (m) => (/[，,、；;]/.test(m) ? "。" : "")).replace(/^[，,。.!！、\s]+/u, "").trim();
}

// A clause that says something was done, and the tools that do each kind of thing.
const DONE = /已经|已經|已|成功|\b(?:done|i(?:'ve| have)|i (?:\w+ed|drew)|now (?:marked|open|showing))\b/iu;
const NOT = /没有|沒有|没能|沒能|未能|未|无法|無法|不能|不了|做不到|失败|失敗|\b(?:not|couldn'?t|can'?t|cannot|unable|failed)\b/iu;
const KINDS = [
  { re: /标注|標註|标出|標出|标记|標記|标好|標好|圈出|圈了|画了|畫了|画出|畫出|画好|畫好|画上|畫上|写在|寫在|写到屏幕|\b(?:marked|highlighted|circled|drew|drawn)\b/iu, tools: ["mark_screen", "draw"] },
  { re: /(?:换|換|改|切换|切換|调|調)(?:成|为|為|到|了).{0,12}?(?:声|聲|音色)|\bvoice\b/iu, tools: ["change_settings"] },
  // "已经打开了" also reports a state ("it is already open"), so opening is not checked; bringing a window forward is.
  { re: /(?:切|换|換|调|調|放|带|帶|拉)(?:到|至|回)?了?前台|\b(?:to the front|brought .{1,30} forward)\b/iu, tools: ["activate_app", "open_app"] },
  { re: /清除|清空|擦掉|\bcleared\b/iu, tools: ["mark_screen", "press_key", "click"] },
];

/**
 * The first kind of thing the answer says was done while no tool that does it succeeded in the run, as {said, tools};
 * null when every claim is backed (or the answer claims nothing, or says it is not done). okTools: the names of the
 * run's tools that ran without error.
 */
export function falseClaim(text, okTools = new Set()) {
  const s = String(text ?? "");
  if (/^\s*\**\s*(?:NOT DONE|未完成|无法完成|未能完成)/i.test(s)) return null;
  for (const clause of s.match(CLAUSE) ?? []) {
    if (!DONE.test(clause) || NOT.test(clause)) continue;
    const kind = KINDS.find((k) => k.re.test(clause));
    if (kind && !kind.tools.some((t) => okTools.has(t))) return { said: clause.trim(), tools: kind.tools };
  }
  return null;
}

const OPENED = /打开了|打開了|开启了|開啟了|搜索了|搜尋了|\b(?:opened|is open|are open|searched)\b/iu, TRIED = /尝试|嘗試|试着|試著|\b(?:tried|trying)\b/iu;
/** Does the answer report the task as done? Not one that says what failed, starts with "NOT DONE:", or only asks back. */
export function saysDone(text) {
  const s = String(text ?? "").trim();
  if (/^\**\s*(?:NOT DONE|未完成|无法完成|未能完成)/i.test(s)) return false;
  if ((s.match(CLAUSE) ?? []).some((c) => (DONE.test(c) || OPENED.test(c)) && !NOT.test(c) && !TRIED.test(c) && !/[?？]\s*$/.test(c))) return true;
  return !!s && !NOT.test(s) && !/[?？]\s*$/.test(s);
}

/** The message that sends a run back after a false claim (Verifier.review). */
export const CLAIM_PUSH = (c) => `You said "${c.said}", but no ${c.tools.join(" or ")} call succeeded in this task, so it is not done. ` +
  "Do it now with that tool, or say plainly that it is not done and why. Do not say it is done before the tool succeeded.";
