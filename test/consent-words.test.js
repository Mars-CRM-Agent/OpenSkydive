// Which labels pay, and which spoken words answer (src/consent/words.js, phrase.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { amounts, labelKind } from "../src/consent/words.js";
import { declinedText, langOf, question, spokenAnswer } from "../src/consent/phrase.js";

const all = (kind, labels) => { for (const l of labels) assert.equal(labelKind(l), kind, l); };

test("labels that pay, in Chinese and English", () => {
  all("pay", ["确认支付", "确认付款", "立即支付", "立即付款", "支付 ¥99.00", "确认支付¥99", "提交订单", "提交订单并支付", "同意协议并支付", "确认转账", "立即充值", "确认打赏", "打赏 5 元", "塞钱进红包", "免密支付", "确认续费", "立即续费 ¥30/月", "確認付款", "立即付款 NT$300", "確認轉帳", "滑动支付", "立即购买", "确认开通并支付",
    "Pay now", "Pay $99.00", "Pay US$1,299.00", "Pay with card", "Confirm payment", "Confirm and pay", "Place order", "Place your order", "Submit order", "Complete purchase", "Buy now", "Send $20", "Confirm transfer", "Top up $10", "Donate $5", "Subscribe for $9.99/month", "Start subscription", "Slide to pay", "Buy App"]);
});

test("labels about payments that do not pay", () => {
  all("safe", ["支付方式", "支付设置", "支付密码", "付款记录", "转账记录", "支付成功", "退款", "取消", "修改收货地址", "Payment methods", "Payment history", "Billing settings", "Cancel", "Edit", "Change", "Not now", "Refund"]);
  all("other", ["支付宝小程序开发教程", "How payments work", "蓝山咖啡", "Blue Hill Coffee", "加密通话"]);
  all("bare", ["支付", "付款", "转账", "去结算", "Checkout", "Pay", "Send"].slice(0, 6));
  all("generic", ["确定", "确认", "继续", "OK", "Continue", "Confirm", "提交"]);
  all("sub", ["订阅", "Subscribe", "Upgrade", "开通会员"]);
  all("method", ["微信支付", "支付宝", "Apple Pay", "PayPal", "招商银行储蓄卡(1234)", "Visa ending 4242"]);
});

test("amounts need a currency", () => {
  assert.deepEqual(amounts("合计 ¥1,299.50").map((a) => [a.value, a.currency]), [[1299.5, "¥"]]);
  assert.deepEqual(amounts("共 99 元").map((a) => [a.value, a.currency]), [[99, "CNY"]]);
  assert.deepEqual(amounts("Total US$ 20").map((a) => [a.value, a.currency]), [[20, "USD"]]);
  assert.deepEqual(amounts("HK$88 或 NT$300").map((a) => a.currency), ["HKD", "TWD"]);
  assert.equal(amounts("订单 20261223 共 3 件").length, 0);
  assert.equal(amounts("v2.10, 50% off").length, 0);
});

test("the question names only what was read", () => {
  const cny = { value: 99, currency: "¥" };
  assert.equal(question({ amount: cny, payee: "蓝山咖啡" }, "zh-Hans"), "要付款 99 元给蓝山咖啡，同意吗？");
  assert.equal(question({ amount: cny }, "zh-Hans"), "要付款 99 元，同意吗？");
  assert.equal(question({ amount: null }, "zh-Hans"), "要付款，看不清金额，请核对屏幕。同意吗？");
  assert.equal(question({ action: "transfer", amount: cny, payee: "张三", changed: true }, "zh-Hans"), "付款内容变了，要转账 99 元给张三，同意吗？");
  assert.equal(question({ amount: { value: 99.5, currency: "TWD" }, payee: "藍山咖啡" }, "zh-Hant"), "要付款 99.50 新台幣給藍山咖啡，同意嗎？");
  assert.equal(question({ amount: { value: 1299, currency: "USD" }, payee: "Blue Hill Coffee" }, "en"), "Pay US$1,299 to Blue Hill Coffee. Do you agree?");
  assert.equal(question({ amount: null }, "en"), "Pay? The amount is not readable, so check the screen. Do you agree?");
  assert.equal(langOf("买一杯咖啡"), "zh-Hans"); assert.equal(langOf("幫我付款"), "zh-Hant"); assert.equal(langOf("buy a coffee"), "en"); assert.equal(langOf("", "合计"), "zh-Hans");
  for (const r of ["declined", "timeout", "stopped", "closed", "unavailable", "changed"]) for (const l of ["zh-Hans", "zh-Hant", "en"]) assert.ok(declinedText(r, l).length > 8);
});

test("only a whole, plain answer counts", () => {
  for (const s of ["同意", "同意。", "我同意", "同意付款", "确认支付", "Agree", "I agree.", "Yes, I agree", "Approve", "Approved."]) assert.equal(spokenAnswer(s), true, s);
  for (const s of ["拒绝", "我拒绝。", "不同意", "不要付款", "取消", "停止", "拒絕", "Decline", "No", "Cancel", "I don't agree", "Don't pay"]) assert.equal(spokenAnswer(s), false, s);
  for (const s of ["", "嗯", "好", "是", "同意吗", "同意吗？", "要付款 99 元给蓝山咖啡，同意吗？", "同意 拒绝", "他说同意", "我不确定要不要同意", "同意个头", "统一", "yes", "ok", "agree with him", "do you agree", "同意付款 99 元"]) assert.equal(spokenAnswer(s), null, s);
});

test("several pieces are a yes only when nothing else comes before it; a refusal said last stands", () => {
  for (const s of ["我。同意。", "我，同意", "嗯。同意。", "再加一块蛋糕，同意", "I. Agree.", "好。同意。", "付款。同意。"]) assert.equal(spokenAnswer(s), null, s);
  for (const s of ["我同意。", "同意。同意。", "同意，付款。", "Yes, I agree.", "同意。我同意。"]) assert.equal(spokenAnswer(s), true, s);
  for (const s of ["我不。同意。", "不，同意", "先不同意", "同意。不同意。", "再加一块蛋糕。不同意。", "要付款 99 元给蓝山咖啡，同意吗？不同意。"]) assert.equal(spokenAnswer(s), false, s);
});

test("giving up the purchase or exit words alone are a no to a payment question; with a change in them they are no answer", () => {
  for (const s of ["算了，不买了", "算了", "不买了。", "算了，我不想买了", "Never mind, I don't want it", "退出", "不用了。", "退出，不用了", "exit", "Stop.", "停止", "同意，停止", "I agree, stop"]) assert.equal(spokenAnswer(s), false, s);
  for (const s of ["算了，换成美式", "不用了，换成美式", "不要蛋糕", "算了，还是买吧", "退出登录", "再加一块蛋糕", "Stop, yes I agree", "停，同意", "退出，同意", "停止，我同意付款"]) assert.equal(spokenAnswer(s), null, s);
  assert.equal(spokenAnswer("算了，不买了", "delete"), null);
});
