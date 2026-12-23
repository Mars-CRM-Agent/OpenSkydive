// Has the user said who gets a message and what it says? Only the user's own words count (AgentRun.said), never the
// page, the model's text or a client that cannot show them. The words are compared as they are: case, spaces and
// punctuation may differ, one more word, another person ("他" for "你") or a missing second half may not.
import { norm } from "./words.js";

const flat = (s) => norm(s).toLowerCase().replace(/[\p{P}\s]+/gu, "");
// The user's words with every character's place kept, so what stands around a match can be read.
function letters(text) {
  const t = norm(text), out = [];
  for (let i = 0; i < t.length; i++) if (!/[\p{P}\s]/u.test(t[i])) out.push([t[i].toLowerCase(), i]);
  return { t, s: out.map((o) => o[0]).join(""), at: (i) => out[i][1] };
}

// What stands right before the message: "说", "发消息", ":", an opening quote, "saying".
const CUE = /(?:[:：“"「『‘'《]|说(?:一声|一下|句)?|說(?:一聲|一下)?|讲|講|写|寫|内容(?:是|为)?|內容(?:是|為)?|回(?:复|覆|他|她|一句|个|個)?|发(?:送|个|一?条|一句|过去|去)?|發(?:送|個|一?則|一句)?|传|傳|(?:消息|信息|訊息|微信|短信|简讯|簡訊|私信|邮件|郵件|qq)|\b(?:say(?:ing|s)?|that|message|text|write|reply(?: with)?|send|body|email|tell(?:ing)?))[\s,，、]*(?:that\s*)?$/i;
// What may follow it: nothing, a closing quote with anything after it, or, after a comma or a full stop, the next errand.
// "告诉小王我到了，在楼下" with only "我到了" typed is half a message.
const AFTER = /^\s*(?:[\p{P}\s]*$|[”"」』’'》]|[\p{P}\s]*[\p{P}\n][\p{P}\s]*(?:然后|然後|接着|接著|再|之后|之後|完了|并且|並且|就行|就好|就可以|谢谢|謝謝|(?:and then|then|afterwards?|please|thanks)\b))/iu;
const TELL = /(?:告诉|告訴|跟|和|对|對|通知|回复|回覆|给|給|问|問|\b(?:tell|text|message|email|ask|dm|ping|remind))\s*$/i;
const ORDER = /发|發|告诉|告訴|说|說|回复|回覆|通知|写信|寫信|联系|聯絡|传|傳|\b(?:send|tell|text|message|email|e-mail|mail|write|reply|dm|ping|notify|say)\b/i;

// A name as the chat shows it, without a head count or a note: "项目组 (12)", "小王（市场部）".
const names = (to) => [...new Set([norm(to), norm(to).replace(/\s*[（(][^（）()]*[)）]\s*$/, ""), (/^(.*?)\s*<[^>]+@[^>]+>$/.exec(norm(to)) ?? [])[1], (/<([^>]+@[^>]+)>/.exec(norm(to)) ?? [])[1]].map((n) => flat(n ?? "")).filter(Boolean))];

function named(text, to) {
  const s = letters(text);
  for (const n of names(to)) {
    for (let i = s.s.indexOf(n); i >= 0; i = s.s.indexOf(n, i + 1)) {
      const next = s.t[s.at(i + n.length - 1) + 1] ?? "", prev = s.t[s.at(i) - 1] ?? "";
      // A Latin name must stand alone ("Al" is not in "Alice").
      if (/[a-z0-9]/i.test(n[0]) && /[a-z0-9]/i.test(prev)) continue;
      if (/[a-z0-9]/i.test(n.at(-1)) && /[a-z0-9]/i.test(next)) continue;
      return { start: s.at(i), end: s.at(i + n.length - 1) + 1 };
    }
  }
  return null;
}

function quoted(text, content, to) {
  const s = letters(text), c = flat(content);
  if (!c) return false;
  for (let i = s.s.indexOf(c); i >= 0; i = s.s.indexOf(c, i + 1)) {
    const before = s.t.slice(0, s.at(i)), after = s.t.slice(s.at(i + c.length - 1) + 1);
    const goes = /^[\p{P}\s]*(?:发?给|發?給|to)\s*/iu.exec(after); // "send I'm here to Alice"
    if (!AFTER.test(after) && !(goes && named(after, to)?.start === goes[0].length)) continue;
    if (CUE.test(before)) return true;
    const who = named(before, to); // "告诉小王我到了", "tell Alice I'm here"
    if (who && who.end >= before.trimEnd().replace(/[\p{P}\s]+$/u, "").length && TELL.test(before.slice(0, who.start))) return true;
  }
  return false;
}

/** said: what the user said in this task, in order; to: who the message goes to; contents: every text written in it. */
export function saidClearly({ said = [], to, contents = [] }) {
  const words = said.map((s) => String(s ?? "")).filter((s) => s.trim());
  if (!words.length || !to || !contents.length) return false;
  const at = words.findIndex((w) => named(w, to) && ORDER.test(w));
  if (at < 0) return false;
  // The text in the same sentence as the order, or an answer that is the text and nothing else.
  return contents.every((c) => words.some((w) => quoted(w, c, to)) || (flat(c) && words.slice(at + 1).some((w) => flat(w) === flat(c))));
}
