// The words that tell a payment from everything else, in Simplified and Traditional Chinese and English.
// One label (a button's text, or the text at a point) is one of:
//   pay      it pays, transfers, tops up, tips or starts a paid subscription: asked on any page
//   sub      subscribe or upgrade words: a payment only next to a price or on a checkout page
//   bare     "Pay", "支付", "Checkout": a payment only on a checkout page (elsewhere a menu, a tab, a way to the cart)
//   generic  "OK", "确认", "Continue": a payment only on a checkout page
//   method   a wallet or a card by name: a choice, or the wallet's own button on a checkout page
//   safe     cancels, edits or explains: never a payment
//   other    anything else; unknown: no label at all
// Limits (docs/payment-consent.md): other languages, and labels that name neither a payment nor a price.

export const norm = (s) => String(s ?? "").normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
// A label for matching: lower case, no spaces between Chinese characters, no trailing punctuation or arrows.
export const key = (s) => norm(s).toLowerCase().replace(/(?<=[\u3400-\u9fff¥¥])\s+|\s+(?=[\u3400-\u9fff])/g, "").replace(/^[\s\p{P}\p{So}→›»>]+|[\s!！。.,，:：→›»>…]+$/gu, "");

const NUM = String.raw`\d{1,3}(?:[,，]\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const CUR = String.raw`(?:us|hk|nt|s|sg|a|c|au|ca)?\$|¥|¥|€|£|₩|₹|(?:usd|cny|rmb|hkd|twd|sgd|eur|gbp|jpy|aud|cad)(?![a-z])`;
const UNIT = String.raw`元|圆|圓|块钱|塊錢|美元|港币|港幣|港元|台币|臺幣|台幣|新币|新幣|欧元|歐元|英镑|英鎊|日元|日圓|(?:usd|cny|rmb|hkd|twd|sgd|eur|gbp|jpy|aud|cad)(?![a-z])`;
export const AMOUNT = new RegExp(`(?<![\\w.])(${CUR})\\s*(${NUM})(?![\\d%])|(?<![\\w.,$])(${NUM})\\s*(${UNIT})`, "giu");

/** The amounts written in a text: [{value, currency, text}]. A bare number is never an amount. */
export function amounts(text) {
  const out = [];
  for (const m of norm(text).matchAll(AMOUNT)) {
    const value = Number((m[2] ?? m[3]).replace(/[,，]/g, ""));
    if (Number.isFinite(value)) out.push({ value, currency: currency(m[1] ?? m[4]), text: m[0], at: m.index });
  }
  return out;
}

const CURRENCIES = [
  [/^(us\$|usd|美元)$/, "USD"], [/^(hk\$|hkd|港币|港幣|港元)$/, "HKD"], [/^(nt\$|twd|台币|臺幣|台幣)$/, "TWD"], [/^(s\$|sg\$|sgd|新币|新幣)$/, "SGD"],
  [/^(a\$|au\$|aud)$/, "AUD"], [/^(c\$|ca\$|cad)$/, "CAD"], [/^(€|eur|欧元|歐元)$/, "EUR"], [/^(£|gbp|英镑|英鎊)$/, "GBP"], [/^(jpy|日元|日圓)$/, "JPY"],
  [/^(cny|rmb|元|圆|圓|块钱|塊錢)$/, "CNY"], [/^₩$/, "KRW"], [/^₹$/, "INR"], [/^\$$/, "$"], [/^[¥¥]$/, "¥"],
];
const currency = (s) => CURRENCIES.find(([re]) => re.test(String(s).toLowerCase()))?.[1] ?? "?";

// Names of pages and settings about payments, and what comes after one: never the payment itself.
const ABOUT = /(?:支付|付款|转账|轉帳|轉賬|充值|儲值|订阅|訂閱|打赏|打賞)(?:方式|记录|記錄|设置|設定|設置|密码|密碼|管理|说明|說明|帮助|幫助|协议|協議|明细|明細|详情|詳情|成功|失败|失敗|结果|結果|完成|状态|狀態|安全|中心|宝$|寶$)|(?:payment|billing|transfer|subscription|order|purchase)s? (?:methods?|history|settings?|details?|options?|status|help|info(?:rmation)?|terms|policy|successful|complete[d]?|failed|received|summary)$|退款|refund|已支付|已付款|^paid\b/i;
const SAFE = /^(?:取消|返回|关闭|關閉|稍后|稍後|以后再说|以後再說|暂不|暫不|不了|不用了|放弃|放棄|否|不同意|拒绝|拒絕|修改|编辑|編輯|更改|更换|更換|删除|刪除|清空|添加|新增|选择|選擇|查看|展开|展開|收起|复制|複製|刷新|搜索|搜尋|帮助|幫助|客服|联系|聯絡|分享|收藏|首页|首頁|更多|全选|全選|使用优惠|优惠|優惠|发票|發票|备注|備註|数量|數量|增加|减少|減少|加入购物车|加入購物車|cancel|back|close|later|not now|maybe later|no\b|decline|dismiss|edit|change|modify|remove|delete|clear|add |apply|select|choose|view|show|hide|see |learn more|details|copy|refresh|search|help|support|contact|share|save|home|more|menu|increase|decrease|quantity|sign |log |minimi[sz]e|maximi[sz]e|zoom|reload|bookmark|forward|previous|上一步|最小化|最大化|还原)/i;

const ZH_PAY = /(?:确认|確認|确定|確定|立即|马上|馬上|现在|現在|同意|授权|授權|继续|繼續|去)?(?:并|並|协议并|协议並|協議並)?(?:支付|付款|付费|付費|扣款|代扣|转账|轉帳|轉賬|充值|儲值|打赏|打賞|赞赏|讚賞|续费|續費)/;
const PAY_ZH = [
  /^(?:确认|確認|确定|確定|立即|马上|馬上|现在|現在|同意|授权|授權|一键|一鍵)(?:并|並|协议并|协议並|協議並|开通并|開通並|订阅并|訂閱並)?(?:支付|付款|付费|付費|扣款|代扣|转账|轉帳|轉賬|充值|儲值|打赏|打賞|赞赏|讚賞|续费|續費|购买|購買|下单|下單)/,
  /(?:并|並|及)(?:支付|付款|付费|付費|续费|續費)/, /(?:滑动|滑動|拖动|拖動|长按|長按).{0,6}(?:支付|付款|转账|轉帳)$/,
  /^(?:提交订单|提交訂單|送出訂單|下單|确认下单|確認下單|确认订单|確認訂單|免密支付|极速支付|極速支付|指纹支付|指紋支付|刷脸支付|刷臉支付|面容支付|塞钱进红包|塞錢進紅包|发红包给|轉帳給|转账给|转给|滑动支付|滑動支付|长按支付|長按支付|开启自动续费|開啟自動續費|开通自动续费)/,
];
const PAY_EN = [
  /^(?:pay|donate|tip|send|transfer|top up|top-up|add|give|contribute) (?:now )?(?:us|hk|nt|s|sg|a|c)?[$¥¥€£₩₹] ?\d/,
  /^(?:pay|buy|purchase|donate|transfer|top up|renew|check ?out|order) (?:now|today|securely)(?! (?:later|with))/, /^pay (?:with|using|by|in full|the|this|bill|invoice|for|to|and|&) ?/, /^(?:slide|swipe|hold|tap|click|double[- ]click) to (?:pay|buy|purchase|transfer|send)/,
  /^(?:confirm|authori[sz]e|approve|complete|submit|make|finish|review and|agree and|agree &|accept and|continue and|accept &|save and|save &)(?: (?:your|the|this|and|&|my|a))* ?(?:pay|payment|purchase|order|transfer|top[- ]?up|donation|subscription|booking and pay)\b/,
  /^(?:place|submit) (?:your |my |the )?order/, /^(?:send|request) (?:money|payment|funds)$/, /^(?:confirm|complete) (?:and|&) pay/, /^buy (?:now )?with/, /^(?:start|begin) (?:my |your |the )?(?:paid |annual |monthly )?(?:subscription|membership)/, /^1-click|^one-click (?:buy|pay)/,
];
const SUB = /^(?:立即|马上|馬上|确认|確認)?(?:订阅|訂閱|开通|開通|升级|升級|购买会员|購買會員|成为会员|成為會員)|^(?:subscribe|upgrade|join|go (?:pro|premium|plus)|get (?:pro|premium|plus)|start (?:free )?trial|start (?:my |your )?(?:free )?trial|try (?:it )?free|activate|become a member|renew)\b/;
const BARE = /^(?:支付|付款|付费|付費|转账|轉帳|轉賬|充值|儲值|打赏|打賞|赞赏|讚賞|购买|購買|去支付|去付款|去结算|去結算|结算|結算|结账|結帳|結賬|去结账|立即抢购|立即搶購|立即预订|立即預訂|pay|payment|buy|purchase|order|donate|tip|transfer|send|top[- ]?up|check ?out|proceed to (?:checkout|payment|pay)|continue to (?:payment|pay|checkout)|go to checkout|book now|reserve|get)(?:\(\d+\))?$/;
const GENERIC = /^(?:确定|確定|确认|確認|好|好的|是|是的|提交|下一步|继续|繼續|同意|同意并继续|同意並繼續|完成|允许|允許|授权|授權|验证|驗證|ok|okay|yes|confirm|submit|next|continue|proceed|agree|accept|agree (?:and|&) continue|accept (?:and|&) continue|done|finish|allow|authori[sz]e|approve|verify|send|go)$/;

const METHOD = /^(?:微信支付|微信|支付宝|支付寶|云闪付|雲閃付|银联|銀聯|花呗|余额|餘額|零钱|零錢|数字人民币|apple ?pay|google ?pay|samsung pay|pay ?pal|venmo|cash app|amazon pay|shop pay|link|klarna|afterpay|visa|mastercard|amex|american express|.{2,12}银行.{0,14}|.{2,12}銀行.{0,14}|(?:visa|mastercard|amex).{0,24})$/;

/** What a label is (see the top of this file). `why` names the rule for the log, never the page's text. */
export function labelKind(label) {
  const k = key(label);
  if (!k) return "unknown";
  if (k.length > 60) return "other"; // a sentence, not a control
  const about = ABOUT.test(k);
  if (!about && (PAY_ZH.some((re) => re.test(k)) || PAY_EN.some((re) => re.test(k)))) return "pay";
  if (!about && amounts(k).length && (ZH_PAY.test(k) || /购买|購買|订阅|訂閱|开通|開通|\b(?:pay|buy|subscribe|purchase|order|donate|upgrade|renew|transfer|tip)\b/.test(k))) return "pay";
  if (/^(?:buy|购买|購買) ?(?:the )?app$/.test(k)) return "pay";
  if (METHOD.test(k)) return "method";
  if (BARE.test(k)) return "bare";
  if (GENERIC.test(k)) return "generic";
  if (about || SAFE.test(k)) return "safe";
  if (SUB.test(k)) return "sub";
  return "other";
}

/** What the step does, for the question: transfer, topup, tip, subscribe or pay. */
export function actionOf(...texts) {
  for (const t of texts.map(key)) {
    if (/转账|轉帳|轉賬|转给|\btransfer\b|send money/.test(t)) return "transfer";
    if (/充值|儲值|top[- ]?up/.test(t)) return "topup";
    if (/打赏|打賞|赞赏|讚賞|\btip\b|donat/.test(t)) return "tip";
    if (/订阅|訂閱|续费|續費|开通|開通|subscri|renew|membership|upgrade|trial/.test(t)) return "subscribe";
  }
  return "pay";
}

export const TITLE = /收银台|收銀台|收銀臺|结账|結帳|結賬|结算|結算|确认订单|確認訂單|订单确认|支付订单|付款|支付(?!宝|寶)|转账|轉帳|轉賬|充值|续费|續費|check ?out|cashier|\bpayments?\b|\bpay\b|billing|place (?:your )?order|confirm (?:your )?(?:order|purchase)|transfer money|top[- ]?up/i;
export const URL_PAY = /[/.?&=_-](?:checkout|cashier|payments?|pay|paynow|billing|order-?confirm|confirm-?order|subscribe|topup|recharge|transfer)(?=[/.?&=_#-]|$)/i;
export const TOTALS = [
  /实付款?|實付|应付|應付|支付金额|支付金額|付款金额|付款金額|转账金额|轉帳金額|充值金额|充值金額|待支付|需支付|扣款金额|amount (?:due|to pay|payable)|total due|you(?:'ll| will)? pay|due today|to pay\b|payment amount/i,
  /订单金额|訂單金額|订单总额|訂單總額|合计|合計|总计|總計|总价|總價|总额|總額|共计|共計|order total|grand total|^total\b|\btotal[:：]?$/i,
];
export const CHECKOUT_WORDS = [...TOTALS, /支付方式|付款方式|选择支付|選擇付款|payment method|pay with/i, /银行卡|信用卡|储蓄卡|銀行卡|card number|cvv|cvc|credit card|debit card/i,
  /收货地址|收貨地址|配送方式|shipping address|billing address|delivery (?:address|method)/i, /收款方|收款人|商户名称|商戶名稱|^(?:付款给|付款給|支付给|支付給|转账给|轉帳給)|payee|recipient|pay to\b|merchant/i,
  /支付密码|支付密碼|付款密碼|payment (?:password|pin)|passcode to pay/i, /自动续费|自動續費|自动续订|自動續訂|auto-?renew|renews? (?:automatically|on)|per month|\/ ?(?:month|mo|year|yr|月|年)\b|每月|每年/i];
export const RECURRING = CHECKOUT_WORDS.at(-1);
