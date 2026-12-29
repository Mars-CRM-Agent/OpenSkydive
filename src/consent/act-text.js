// The question before a deletion, a public post or a message, and what a refusal says. As phrase.js does for a
// payment: only what is known is named, and what is not known is said to be unclear.
const LONG = 60;
const clip = (s, lang) => { const c = [...String(s).replace(/\s+/g, " ").trim()]; if (c.length <= LONG) return c.join(""); const more = c.slice(0, LONG).join(""); return lang === "zh-Hans" ? `${more}…（共 ${c.length} 字）` : lang === "zh-Hant" ? `${more}…（共 ${c.length} 字）` : `${more}… (${c.length} characters)`; };
const q = (s, lang) => (lang.startsWith("zh") ? `「${clip(s, lang)}」` : `“${clip(s, lang)}”`);

/** want: {kind, what, count, forever, to, text, changed}. */
export function actQuestion({ kind, what, count, forever, to, text, changed = false }, lang) {
  const zh = lang.startsWith("zh"), t = lang === "zh-Hant", pick = (a, b) => (t ? b : a);
  if (!zh) {
    const head = changed ? "It changed. " : "", ask = " Do you agree?", look = " so check the screen.";
    if (kind === "delete") {
      const verb = forever ? "Permanently delete" : "Delete", n = count > 1 ? `${count} items` : "";
      if (!what && !n) return `${head}${verb} this? What it is cannot be read,${look}${ask}`;
      return `${head}${verb} ${what ? `${q(what, lang)}${n ? ` and more, ${n} in all` : ""}` : n}.${ask}`;
    }
    if (kind === "publish") return text ? `${head}Post ${q(text, lang)} publicly.${ask}` : `${head}Post this publicly? The text cannot be read,${look}${ask}`;
    if (!to && !text) return `${head}Send this message? Who gets it and what it says cannot be read,${look}${ask}`;
    if (!to) return `${head}Send ${q(text, lang)}? Who gets it cannot be read,${look}${ask}`;
    return text ? `${head}Send ${q(text, lang)} to ${to}.${ask}` : `${head}Send a message to ${to}? What it says cannot be read,${look}${ask}`;
  }
  const head = changed ? pick("内容变了，", "內容變了，") : "", ask = pick("同意吗？", "同意嗎？"), look = pick("请核对屏幕。", "請核對螢幕。");
  const latin = (s) => (/^[A-Za-z0-9]/.test(s) ? " " : ""), end = (s) => (/[A-Za-z0-9]$/.test(s) ? " " : "");
  if (kind === "delete") {
    const verb = forever ? pick("永久删除", "永久刪除") : pick("删除", "刪除");
    if (!what && !(count > 1)) return `${head}要${verb}，${pick("看不清是什么，", "看不清是什麼，")}${look}${ask}`;
    return `${head}要${verb}${what ? `${q(what, lang)}${count > 1 ? `等 ${count} ${pick("项", "項")}` : ""}` : ` ${count} ${pick("项", "項")}`}，${ask}`;
  }
  if (kind === "publish") return text ? `${head}要${pick("公开发布", "公開發佈")}${q(text, lang)}，${ask}` : `${head}要${pick("公开发布，看不清内容，", "公開發佈，看不清內容，")}${look}${ask}`;
  if (!to) return `${head}要${pick("发送", "傳送")}${text ? q(text, lang) : pick("消息", "訊息")}，${text ? pick("看不清发给谁，", "看不清傳給誰，") : pick("看不清对象和内容，", "看不清對象和內容，")}${look}${ask}`;
  const who = `${latin(to)}${to}${end(to)}`;
  return text ? `${head}要${pick("给", "給")}${who}${pick("发", "傳")}${q(text, lang)}，${ask}` : `${head}要${pick("给", "給")}${who}${pick("发消息，看不清内容，", "傳訊息，看不清內容，")}${look}${ask}`;
}

const DONE = { delete: ["没有删除", "沒有刪除", "Nothing was deleted"], publish: ["没有发布", "沒有發佈", "Nothing was posted"], message: ["没有发送", "沒有傳送", "Nothing was sent"] };
const WHY = { declined: ["你拒绝了", "你拒絕了", "you declined"], changed: ["内容一直在变", "內容一直在變", "it kept changing"] };
/** The answer of a run that stopped at one of these, or null for a payment. why: the shared reasons (phrase.js). */
export function notDone(kind, reason, lang, why) {
  const d = DONE[kind]; if (!d) return null;
  const i = lang === "zh-Hant" ? 1 : lang.startsWith("zh") ? 0 : 2, w = (WHY[reason] ?? why)[i];
  return i === 2 ? `${d[2]}: ${w}. The task has stopped.` : `${d[i]}：${w}，${i ? "任務" : "任务"}已停下。`;
}

const NOUN = { payment: "payment", delete: "deletion", publish: "post", message: "message" };
export const nounOf = (kind) => NOUN[kind] ?? "payment";
export const kindOf = (noun) => Object.keys(NOUN).find((k) => NOUN[k] === noun) ?? "payment";
