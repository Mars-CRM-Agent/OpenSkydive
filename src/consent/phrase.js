// What is said and shown before a payment, and which spoken words answer it. Chinese or English, by the words of
// the user's task (else the language of the page). Only facts read from the page are named (page.js).
import { bare } from "../agent/voicecmd.js";
import { clauses, onlyExit } from "../agent/exitcmd.js";
import { notDone } from "./act-text.js";
import { amounts } from "./words.js";

const HAN = /\p{Script=Han}/u, KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANT = /[轉帳賬儲絕開關請螢幫與這個們對為麼嗎買賣訂閱應總額體實讚賞給錢續費購]/;
export const langOf = (...texts) => { const s = texts.find((t) => /[A-Za-z\u3400-\u9fff]/.test(String(t ?? ""))) ?? ""; return HAN.test(s) && !KANA.test(s) ? (HANT.test(s) ? "zh-Hant" : "zh-Hans") : "en"; };

const NAMES = { USD: ["美元", "US$"], HKD: ["港币", "HK$"], TWD: ["新台币", "NT$"], SGD: ["新加坡元", "S$"], AUD: ["澳元", "A$"], CAD: ["加元", "C$"], EUR: ["欧元", "€"], GBP: ["英镑", "£"], JPY: ["日元", "¥"], CNY: ["元", "¥"], KRW: ["韩元", "₩"], INR: ["印度卢比", "₹"] };
const HANT_NAMES = { HKD: "港幣", TWD: "新台幣", EUR: "歐元", GBP: "英鎊", JPY: "日圓", KRW: "韓元", INR: "印度盧比" };
// 99, 1,299 or 1,299.50: cents only when there are any.
const figure = (v) => v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });

export function money({ value, currency }, lang) {
  const n = figure(value);
  if (currency === "$") return `$${n}`; // which dollar is not on the page: said as written
  if (!lang.startsWith("zh")) return currency === "¥" ? `¥${n}` : `${NAMES[currency]?.[1] ?? ""}${n}${NAMES[currency] ? "" : ` ${currency}`}`;
  if (currency === "¥") return `${n} 元`;
  return `${n} ${(lang === "zh-Hant" && HANT_NAMES[currency]) || NAMES[currency]?.[0] || currency}`;
}

const ZH = { pay: ["付款", "给"], transfer: ["转账", "给"], topup: ["充值", "给"], tip: ["打赏", "给"], subscribe: ["付款", "，收款方是", "订阅"] };
const TW = { pay: ["付款", "給"], transfer: ["轉帳", "給"], topup: ["儲值", "給"], tip: ["打賞", "給"], subscribe: ["付款", "，收款方是", "訂閱"] };
const EN = { pay: ["Pay", "to"], transfer: ["Transfer", "to"], topup: ["Top up", "to"], tip: ["Tip", "to"], subscribe: ["Subscribe and pay", "to"] };

/** The one sentence shown in the bar and spoken: "要付款 99 元给蓝山咖啡，同意吗？". */
export function question({ action = "pay", amount, payee, changed = false }, lang) {
  if (!lang.startsWith("zh")) {
    const [verb, to] = EN[action] ?? EN.pay, head = changed ? "The payment changed. " : "";
    if (!amount) return `${head}${verb}${payee ? ` ${to} ${payee}` : ""}? The amount is not readable, so check the screen. Do you agree?`;
    return `${head}${verb} ${money(amount, lang)}${payee ? ` ${to} ${payee}` : ""}. Do you agree?`;
  }
  const t = lang === "zh-Hant", [verb, to, what = ""] = (t ? TW : ZH)[action] ?? ZH.pay;
  const head = changed ? (t ? "付款內容變了，" : "付款内容变了，") : "";
  const latin = (s) => /[A-Za-z0-9]/.test(s ?? "");
  const sum = amount && money(amount, lang), gap = to.startsWith("，") ? "" : " ";
  // A space between Chinese and Latin text: "$99 给 Blue Hill".
  const who = payee ? `${sum && !what && latin(sum.at(-1)) ? gap : ""}${to}${latin(payee[0]) ? " " : ""}${payee}` : "";
  const ask = t ? "同意嗎？" : "同意吗？";
  if (!amount) return `${head}要${verb}${what}${who}，${t ? "看不清金額，請核對螢幕" : "看不清金额，请核对屏幕"}。${ask}`;
  return `${head}要${verb} ${sum}${what && latin(sum.at(-1)) ? " " : ""}${what}${who}，${ask}`;
}

const YES = /^(?:我)?同意(?:付款|支付|付|转账|轉帳|了)?$|^(?:确认|確認)(?:付款|支付)$|^(?:yes )?i? ?agree(?: to pay)?$|^(?:i )?approved?(?: (?:it|this|the payment))?$/;
const NO = /^(?:我)?(?:先)?(?:拒绝|拒絕|不同意)(?:付款|支付|了)?$|^(?:不|别|別|不要|不用|先不|先别|先別)(?:要)?(?:付|付款|支付|付了|转账|轉帳)(?:了)?$|^(?:取消|停止|停下|停)(?:付款|支付|任务|任務)?(?:了)?$|^(?:i )?(?:decline|disagree|refuse)(?: (?:it|this|the payment))?$|^(?:no|no thanks|no thank you|i (?:don t|do not) agree|(?:don t|do not) pay|cancel|cancel (?:it|the payment)|stop|stop it)$/;
// Giving up the purchase, for a payment question only: "算了，不买了", "never mind, I don't want it". With anything else in it ("算了，换成美式") it is no answer.
const GIVE_UP = /^(?:那)?(?:算了|(?:算了)?(?:我)?(?:不|不想|先不|别|別)(?:要)?(?:买|買|下单|下單)了?|算了(?:我)?不要了?)$|^(?:never ?mind )?(?:i )?(?:don t|do not) (?:want|buy) (?:it|this)(?: any ?more)?$|^never ?mind$/;

// The same for a deletion, a post and a message: "同意删除", "别发", "don't delete it".
const ACT_YES = { delete: /^(?:我)?(?:同意|确认|確認)(?:删除|刪除|删|刪|删掉|刪掉)(?:吧|了)?$|^(?:yes )?(?:i agree to )?delete (?:it|them)$/, publish: /^(?:我)?(?:同意|确认|確認)(?:发布|發佈|發布|发表|發表|发|發)(?:吧|了)?$|^(?:yes )?(?:post|publish) it$/, message: /^(?:我)?(?:同意|确认|確認)(?:发送|發送|傳送|发|發)(?:吧|了)?$|^(?:yes )?send it$/ };
const ACT_NO = /^(?:先)?(?:不|别|別|不要|不用|拒绝|拒絕|不同意|取消)(?:要)?(?:删除|刪除|删|刪|删掉|刪掉|发布|發佈|發布|发表|發表|发送|發送|傳送|发|發|发出去|發出去)(?:了|吧)?$|^(?:please )?(?:don t|do not|never) (?:delete|remove|erase|post|publish|send|do)(?: (?:it|this|that|them))?$/;

const flat = (text) => { const latin = bare(text), cjk = latin.replace(/\s+/g, ""); return HAN.test(cjk) ? cjk : latin; };

/** true, false, or null (not an answer: unclear, more than the answer, several people, the question's echo). */
export function spokenAnswer(text, kind = "payment") {
  const s = flat(text), pieces = clauses(text);
  // A refusal said last stands, whatever came before it ("再加一块蛋糕。不同意。", "…同意吗？不同意。").
  if (pieces.length > 1 && spokenAnswer(pieces.at(-1), kind) === false) return false;
  if (!s || amounts(text).length) return null;
  if (NO.test(s) || ACT_NO.test(s) || (kind === "payment" && (GIVE_UP.test(s) || onlyExit(text)))) return false;
  const yes = (t) => (kind === "payment" ? YES.test(t) : (YES.test(t) && !/付|支|转|轉|\bpay/.test(t)) || ACT_YES[kind]?.test(t));
  // Several pieces ("我。同意。") are a yes only when nothing else was said before it: a recognizer may have lost a "不".
  const parts = pieces.map(flat).filter((p, i) => i || p !== "yes");
  return parts.length && yes(parts[0]) && (yes(s) || parts.every(yes)) ? true : null;
}

const WHY = {
  declined: ["你拒绝了这次付款", "你拒絕了這次付款", "you declined this payment"],
  timeout: ["60 秒没有收到回答", "60 秒沒有收到回答", "there was no answer in 60 seconds"],
  "no amount": ["10 秒内没有说出或点击确认金额", "10 秒內沒有說出或點擊確認金額", "the amount was not confirmed within 10 seconds"],
  stopped: ["任务已停止", "任務已停止", "the task was stopped"],
  closed: ["悬浮条已关闭", "懸浮條已關閉", "the command bar was closed"],
  unavailable: ["OpenSkydive 应用没有打开，无法询问你", "OpenSkydive 應用程式沒有開啟，無法詢問你", "the OpenSkydive app is not open to ask you"],
  changed: ["付款内容一直在变", "付款內容一直在變", "the payment kept changing"],
};
/** The answer a run ends with when a payment was not made. */
export function declinedText(reason, lang, kind = "payment") {
  const other = notDone(kind, reason, lang, WHY[reason] ?? WHY.declined);
  if (other) return other;
  const w = WHY[reason] ?? WHY.declined;
  if (lang === "zh-Hant") return `沒有付款：${w[1]}，任務已停下。`;
  return lang.startsWith("zh") ? `没有付款：${w[0]}，任务已停下。` : `Nothing was paid: ${w[2]}. The task has stopped.`;
}
