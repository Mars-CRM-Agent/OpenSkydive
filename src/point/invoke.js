// Marking on request: the command bar takes point shots (a red ring where the pointer is, kept as files) only
// after the user asks for it in words ("标注一下", "我来标注", "圈一下这里", "截图标注", "mark this"), and stops
// when the request is handled or the user says "关闭标注" / "别标了". A sentence that only mentions marking
// ("标注功能有问题") does not ask. The macOS app (MarkIntent.swift) and the Windows app (MarkIntent.cs) use the
// same patterns; test/fixtures/mark-intent.json holds the sentences all three are checked against.
//
// A bare request with no pointing word ("我来标注") is handled by the app and not sent: marking stays on for the
// next take. A take that says more ("圈一下这里", "这里和这里有问题") is sent with its shots, and marking ends.
//
// The patterns are kept as plain strings so they read the same in JavaScript, Swift (ICU) and .NET.

// 标 inside another word (目标, 坐标, 指标, 商标, 路标, 图标) is not "mark".
const NOT_WORD = "(?<![目坐指商路图圖锦錦夺奪达達航鼠招投])";
export const INVOKE = [
  `${NOT_WORD}(标注|標註|标记|標記|标|標)(一下|一下子)`,
  "(我来|我來|我要|帮我|幫我|给我|給我|开始|開始|进入|進入|打开|打開)(一下)?(截图|截圖)?(标注|標註|标记|標記)",
  "(标注|標註|标记|標記)(这|這|那|此)",
  "圈(一下|一圈|起来|起來|出|下)",
  "(画|畫)(个|個|一个|一個)?圈",
  "(截图|截圖|截个图|截個圖)(并|並|然后|然後|来|來|再)?(标注|標註|标记|標記)",
  "\\b(let me (mark|annotate)|i'?ll (mark|annotate)|(mark|annotate|circle) (this|that|it|here|there|these)|start (marking|annotating)|screenshot and (mark|annotate)|mark (it|this) up)\\b",
].join("|");
export const EXIT = [
  "(关闭|關閉|停止|退出|取消|结束|結束)(所有|全部|一切)?(的)?(标注|標註|标记|標記)",
  "(别|別|不要|不用|甭)(再)?(标|標|圈)",
  "\\b((stop|quit|end|cancel) (marking|annotating|annotations?|the marks)|no more marks|turn off (the )?(marks|marking|annotations?))\\b",
].join("|");
// What may be left around a bare request ("请标注一下吧", "好，别标了") without making it a sentence of its own.
export const FILLER = "[\\s\\p{P}]|请|請|吧|啊|呀|哈|嗯|好的|好|一下|现在|現在|帮我|幫我|我来|我來|了|\\b(please|ok|okay|now)\\b";

import { deictics } from "./deixis.js";

const invokeRe = new RegExp(INVOKE, "giu");
const exitRe = new RegExp(EXIT, "giu");
const fillerRe = new RegExp(FILLER, "giu");

const last = (re, s) => { let at = -1; re.lastIndex = 0; for (let m; (m = re.exec(s));) at = m.index; return at; };

// "invoke", "exit" or null: what the latest of the user's marking words in `text` asks for.
export function markIntent(text) {
  const s = String(text ?? "");
  // A stop's own words are blanked first, so "关闭标注这个" is not read as "标注这个".
  const e = last(exitRe, s), i = last(invokeRe, s.replace(exitRe, (m) => " ".repeat(m.length)));
  if (i < 0 && e < 0) return null;
  return e >= i ? "exit" : "invoke";
}

// True when `text` is nothing but a marking request or a stop, with no pointing word: the apps handle it
// themselves and do not send it.
export function bareMarkCommand(text) {
  const s = String(text ?? "");
  if (!markIntent(s) || deictics(s).length) return false;
  return s.replace(invokeRe, "").replace(exitRe, "").replace(fillerRe, "").trim() === "";
}

export const invokesMarks = (text) => markIntent(text) === "invoke";

// One command bar's marking state across takes: the reference the apps' MarkSession follows, checked against the
// same fixture. heard() runs on each partial result, click() on each left click, end() when a take is handed over.
export class MarkSession {
  armed = false;
  #pointed = 0;

  /** -> {shoot, clear}: take a shot where the pointer is; clear the marks on screen. */
  // words / clicks: the Settings switches (off by default). On, they mark without asking, as the user chose;
  // off, only an explicit request marks.
  heard(text, { words = false } = {}) {
    const kind = markIntent(text);
    if (kind === "exit") { this.armed = false; return { shoot: false, clear: true }; }
    if (kind === "invoke" && !this.armed) { this.armed = true; this.#pointed = 0; }
    if (!this.armed && !words) return { shoot: false, clear: false };
    const n = deictics(text).length;
    if (n <= this.#pointed) return { shoot: false, clear: false };
    this.#pointed = n;
    return { shoot: true, clear: false };
  }

  click({ clicks = false } = {}) { return this.armed || clicks; }

  /** The take ends with `text`: true to send it. A bare request with no shot yet keeps marking on and is not
   * sent; once it took shots (the user clicked while saying "我来标注") it is sent with them. */
  end(text, { shots = 0 } = {}) {
    this.#pointed = 0;
    const s = String(text ?? "").trim();
    if (!s) return false;
    const kind = markIntent(s), bare = bareMarkCommand(s);
    if (kind === "exit") { this.armed = false; return !bare; }
    if (kind === "invoke" && bare && !shots) { this.armed = true; return false; }
    this.armed = false;
    return true;
  }

  stop() { this.armed = false; this.#pointed = 0; }
}
