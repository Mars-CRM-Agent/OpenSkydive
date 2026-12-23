// Where a key or a nameless button deletes or sends, by app and by web page (docs/action-consent.md).
import { chatApp } from "../chatguard.js";
import { guardedApp } from "../keyguard.js";

const base = (app) => String(app ?? "").trim().toLowerCase().split(/[\\/]/).pop().replace(/\.(?:app|exe)$/, "");

const MAIL = /^(?:com\.apple\.mail|com\.microsoft\.outlook|com\.readdle\.smartemail-mac|com\.superhuman\.electron|com\.mimestream\.mimestream|mail|microsoft outlook|outlook|olk|spark|superhuman|mimestream|thunderbird|org\.mozilla\.thunderbird|邮件|郵件|网易邮箱大师|foxmail|com\.tencent\.foxmail)$/;
export const mailApp = (app) => MAIL.test(base(app));
export const chat = (app) => chatApp(app) ?? guardedApp(app);

// The Delete key takes away the selected thing itself here, not a character.
const LISTS = /^(?:com\.apple\.(?:finder|photos|notes|reminders|ical|mail|mobilesms|music|addressbook|voicememos|freeform|shortcuts)|com\.microsoft\.outlook|finder|photos|notes|reminders|calendar|mail|messages|music|contacts|voice memos|shortcuts|访达|訪達|照片|备忘录|備忘錄|提醒事项|提醒事項|日历|行事曆|邮件|郵件|信息|訊息|音乐|通讯录|语音备忘录|快捷指令|explorer|outlook|olk|microsoft outlook|文件资源管理器)$/;
export const listApp = (app) => LISTS.test(base(app)) || !!chat(app);

// Documents: Delete, and a button named so, edits what is written there.
const EDITORS = /^(?:com\.apple\.(?:textedit|calculator|iwork\.(?:pages|numbers|keynote)|pages|numbers|keynote|dt\.xcode)|com\.microsoft\.(?:word|excel|powerpoint|onenote\.mac)|com\.lemon\.lvpro|com\.figma\.desktop|textedit|calculator|calc|calculatorapp|pages|numbers|keynote|xcode|microsoft (?:word|excel|powerpoint)|winword|excel|powerpnt|onenote|剪映|capcut|figma|文本编辑|计算器|文稿|表格|notepad|mspaint|paint|wordpad|记事本|画图|sketch|photoshop|blender)$/;
export const editorApp = (app) => EDITORS.test(base(app)) || /^(?:com\.adobe\.|adobe )/.test(base(app));
// What an editor's Delete button would take away besides text: a whole file.
export const FILES = /文件|檔案|文稿|文档|文檔|笔记|筆記|备忘录|项目|專案|\b(?:files?|documents?|notes?|project|presentation|workbook)\b/i;

const AI = /chatgpt|openai|claude|gemini|copilot|deepseek|豆包|doubao|kimi|perplexity|通义|tongyi|qwen|元宝|yuanbao|文心|grok|\bpoe\b|chat\.z\.ai|mistral/i;
/** A message to a model is not a message to somebody. */
export const aiPage = (app, page) => AI.test(base(app)) || AI.test(page?.url ?? "") || AI.test(String(page?.title ?? "").slice(0, 80));

const WEB_CHAT = /web\.whatsapp|messenger\.com|facebook\.com\/messages|app\.slack\.com|discord\.com\/channels|web\.telegram|teams\.(?:microsoft|live)\.com|messages\.google|instagram\.com\/direct|(?:x|twitter)\.com\/(?:messages|i\/chat)|linkedin\.com\/messaging|im\.dingtalk|feishu\.cn\/.*messenger|\bwhatsapp\b|telegram web|\| slack$|discord \|/i;
export const webChat = (page) => WEB_CHAT.test(page?.url ?? "") || WEB_CHAT.test(String(page?.title ?? ""));
const WEB_MAIL = /mail\.google|outlook\.(?:live|office|office365)\.|mail\.(?:qq|163|126|yahoo|proton)|exmail|\bgmail\b|写信|写邮件|compose/i;
export const webMail = (page) => WEB_MAIL.test(page?.url ?? "") || WEB_MAIL.test(String(page?.title ?? ""));

const mac = String.raw`(?:cmd|command|super|meta|win)`;
/** A key that deletes: {plain} the Delete key alone, {forever} past the trash. Null for any other key. */
export function deleteKey(spec) {
  const k = String(spec ?? "").toLowerCase().replace(/\s+/g, ""), del = "(?:delete|del|backspace|forwarddelete|forward_delete|kp_delete)";
  if (new RegExp(`^${del}$`).test(k)) return { plain: true };
  if (new RegExp(`^${mac}\\+${del}$`).test(k)) return {};
  if (new RegExp(`^shift\\+${del}$`).test(k)) return { forever: true, windows: true };
  if (new RegExp(`^(?=.*${mac})(?:(?:${mac}|shift|alt|option|opt)\\+){2,3}${del}$`).test(k)) return { forever: true };
  return null;
}
export const SEND_KEYS = /^(?:(?:cmd|command|super|meta|ctrl|control)\+)?(?:return|enter|kp_enter)$|^(?:cmd|command|super|meta)\+shift\+d$|^shift\+(?:cmd|command|super|meta)\+d$|^alt\+s$/i;
