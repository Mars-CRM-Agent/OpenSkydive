// Typed text in a chat app goes only into the field and the chat it is meant for (issue: a contact
// name meant for QQ's search box was typed into another person's chat; one Return more sends it).
// Before each {type} step in a chat app, the helper reports where the text would go (`typetarget`,
// native TextInput+Target.swift) without typing it:
// - no field, or several and no click or focus to choose one: refused, nothing typed;
// - a search box (single-line field): typed;
// - a message box: typed only when the step names the chat (`to`, type_text's `to`) and the window
//   title or the open chat's header shows that name; a vision check reads the header when the
//   title does not. Anything else is refused and the planner is told why, so it never types blind.
// WeChat is not listed: it takes input only through the foreground route, whose own window-title
// check aims keys at a named chat (keyguard.js, frontplan.js).
// Executors without `typeTarget` (the chatgpt backend, test fakes) skip the check.
const CHAT_APPS = [
  { label: "QQ", ids: ["com.tencent.qq"], names: ["qq"] },
  { label: "WeCom", ids: ["com.tencent.weworkmac"], names: ["wecom", "企业微信", "wechat work"] },
  { label: "DingTalk", ids: ["com.alibaba.dingtalkmac"], names: ["dingtalk", "钉钉"] },
  { label: "Lark", ids: ["com.electron.lark", "com.bytedance.lark", "com.electron.feishu"], names: ["lark", "feishu", "飞书"] },
  { label: "Telegram", ids: ["ru.keepcoder.telegram", "org.telegram.desktop"], names: ["telegram"] },
  { label: "Discord", ids: ["com.hnc.discord"], names: ["discord"] },
  { label: "Slack", ids: ["com.tinyspeck.slackmacgap"], names: ["slack"] },
  { label: "Messages", ids: ["com.apple.mobilesms"], names: ["messages", "信息", "訊息"] },
  { label: "WhatsApp", ids: ["net.whatsapp.whatsapp", "desktop.whatsapp"], names: ["whatsapp"] },
  { label: "LINE", ids: ["jp.naver.line.mac"], names: ["line"] },
  { label: "Teams", ids: ["com.microsoft.teams2", "com.microsoft.teams"], names: ["microsoft teams", "teams"] },
];

// More chat apps, by bundle id or name: OPENSKYDIVE_CHAT_APPS="com.example.chat,Example Chat".
const extra = (env) => String(env.OPENSKYDIVE_CHAT_APPS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** The chat app `app` names (bundle id, name or .app path), or null. */
export function chatApp(app, env = process.env) {
  const raw = String(app ?? "").trim().toLowerCase();
  if (raw && extra(env).includes(raw)) return String(app).trim();
  const base = (raw.split(/[\\/]/).filter(Boolean).pop() ?? "").replace(/\.(app|exe)$/, "");
  return CHAT_APPS.find((c) => c.ids.includes(raw) || c.names.includes(raw) || c.names.includes(base))?.label ?? null;
}

const SEARCH = /search|搜索|搜尋|查找|find/i;
const norm = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const q = JSON.stringify;
const NOT_TYPED = "nothing was typed";
const AGAIN = "Do not repeat this call unchanged.";

/** True when the target the helper reported is a search box rather than a message box. */
export const isSearchField = (t) => !t.multiline || SEARCH.test(t.label ?? "");

/** The vision question that confirms the open chat is the one with `to`. */
export const chatQuestion = (to) => `Is the chat open in this window the conversation with ${q(to)}? ` +
  `Answer yes only if ${q(to)} is the name shown in the header of the open chat, above its messages; ` +
  `a name seen only in the chat list, the search results or inside messages does not count.`;

/**
 * Checks a {type} step before it runs; throws an Error that starts "nothing was typed" when the
 * text must not be typed. Returns where the text goes: {to, sure} or {search}. engine: the Engine (executor x, vision). step: {type, to?}.
 */
export async function checkChatTyping(engine, app, step, signal) {
  const label = chatApp(app);
  const x = engine.x;
  if (!label || typeof x.typeTarget !== "function") return;
  const t = await x.typeTarget(app);
  if (t.refusal) throw new Error(t.refusal);
  if (!t.found) {
    throw new Error(`${NOT_TYPED}: no text field in ${label} has the keyboard focus. Click the field first (the search box, or the message box of the right chat), then type. ${AGAIN}`);
  }
  if (isSearchField(t)) return { search: true };
  const to = typeof step.to === "string" ? step.to.trim() : "";
  const where = `the message box of the chat open in ${label}${t.window ? ` (window ${q(t.window)})` : ""}`;
  if (!to) {
    throw new Error(`${NOT_TYPED}: this text would go into ${where}, and the call did not say who it is for. ` +
      `To send a message, search the contact, open their chat, then call type_text with to set to their name as the chat shows it. ` +
      `To search, click the search box first. ${AGAIN}`);
  }
  if (t.window && norm(t.window).includes(norm(to))) return { to, sure: true };
  if (!engine.vision?.check || typeof x.frame !== "function") {
    throw new Error(`${NOT_TYPED}: could not confirm that ${where} is the chat with ${q(to)}. Open that chat as its own window, or ask the user to check it. ${AGAIN}`);
  }
  let r;
  try { r = await engine.vision.check(await x.frame(app), chatQuestion(to), { signal }); } catch (e) {
    throw new Error(`${NOT_TYPED}: could not confirm that ${where} is the chat with ${q(to)} (${e.message}). ${AGAIN}`);
  }
  if (!r?.yes) {
    throw new Error(`${NOT_TYPED}: ${where} is not the chat with ${q(to)}${r?.raw ? ` (${String(r.raw).slice(0, 160)})` : ""}. ` +
      `Search ${q(to)}, open that chat, check its header shows the name, then type. If it cannot be found, tell the user. ${AGAIN}`);
  }
  return { to, sure: true };
}
