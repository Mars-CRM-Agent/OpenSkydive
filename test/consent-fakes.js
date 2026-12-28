// A fake executor whose window is a page of test data (never a real shop): accessibility text, OCR boxes, input log.
import { ConsentGate, consentInputs } from "../src/consent/index.js";

export const PAGES = {
  zhPay: { title: "收银台", url: "127.0.0.1:8099/checkout", lines: ["heading 确认订单", "text 收款方", "text 蓝山咖啡", "text 合计", "text ¥99.00", "radio button 微信支付", "button 立即支付", "button 取消", "link 服务条款"] },
  enPay: { title: "Checkout", url: "http://127.0.0.1:8099/checkout", lines: ["heading Checkout", "text Merchant: Blue Hill Coffee", "text Order total", "text $99.00", "radio button PayPal", "button Place order", "button Cancel"] },
  zhConfirm: { title: "支付", url: "", lines: ["text 付款给 蓝山咖啡", "text ¥99.00", "text 支付方式", "text 零钱", "button 确认"] },
  zhRenew: { title: "会员中心", url: "", lines: ["heading 连续包月", "text ¥30/月", "text 自动续费", "button 立即开通"] },
  enRenew: { title: "Go Pro", url: "", lines: ["heading Pro", "text $9.99 per month", "text Renews automatically", "button Subscribe"] },
  noAmount: { title: "收银台", url: "127.0.0.1:8099/checkout", lines: ["text 支付方式", "text 银行卡", "button 确认付款"] },
  article: { title: "如何开通支付功能", url: "127.0.0.1:8099/help", lines: ["heading 支付功能说明", "text 在设置里打开支付,商家即可收款", "link 支付方式", "button 继续", "button 支付设置"] },
  news: { title: "News", url: "127.0.0.1:8099/news", lines: ["heading How payments work", "text Pay later is popular", "button Subscribe", "button OK"] },
  chat: { title: "张三", url: "", lines: ["text 合计 ¥99", "text 收款方是蓝山咖啡,支付方式随便", "text area 输入", "button 发送"] },
};

const box = (label, i) => ({ text: label, x: 100, y: 60 * i + 20, width: 20 * [...label].length, height: 24, confidence: 0.9 });
const labelOf = (l) => l.replace(/^(?:heading|text area|text|radio button|button|link) /, "");

export function fakeApp(page, { thin = false, gate, app = true } = {}) {
  const sent = [];
  const x = {
    page, thin, sent, concurrent: true, shift: 0,
    sizes: new Map([["Shop", { width: 500, height: 400 }]]), windows: new Map([["Shop", { id: 7 }]]), cap: 0,
    lastSize(a) { return this.sizes.get(a) ?? null; },
    lastCaptureId() { return `c${this.cap}`; },
    async laneKey(a) { return /shop/i.test(a) ? "pid:1" : a; },
    async ax() {
      this.cap++;
      const p = this.page, url = p.url ? [`text field Address, Value: ${p.url}`] : [];
      const rows = this.thin ? ["button close"] : [...Array(this.shift).fill("text ad"), ...url, ...p.lines];
      return [`Window: "${p.title}", App: Shop.`, `0 standard window ${p.title}`, ...rows.map((l, i) => `\t${i + 1} ${l}`)].join("\n");
    },
    async screenText(a) { this.sizes.set(a, { width: 1000, height: 800 }); this.windows.set(a, { id: 99 }); return { width: 1000, height: 800, text: this.page.lines.map((l, i) => box(labelOf(l), i)) }; },
    async windowFrame() { return { x: 10, y: 20, width: 500, height: 400 }; },
    async hash() { return "h"; }, async frame() { return Buffer.from(""); }, async reset() {},
    client: { async call(op, args) { sent.push([op, args.target ?? args.key ?? args.text]); return {}; } },
  };
  for (const m of ["click", "clickPoint", "clickText", "key", "type", "drag", "dragPoints", "strokes", "scroll", "drawFront"]) x[m] = async (a, ...r) => { sent.push([m, r[0]]); return "ok"; };
  gate ??= new ConsentGate({ appWaitMs: 5, change: async () => ({ change: false, by: "test" }) }); // other words: no change (consent-change.test.js tests the rest)
  consentInputs(x, gate);
  x.at = (label) => { const i = x.page.lines.findIndex((l) => labelOf(l) === label); return i + 1 + x.shift + (x.page.url ? 1 : 0); };
  // In the caller's 500 px frame: the middle of the label's box, halved.
  x.point = (label) => { const i = x.page.lines.findIndex((l) => labelOf(l) === label), b = box(label, i); return [(b.x + b.width / 2) / 2, (b.y + 12) / 2]; };
  const asked = [], closed = [];
  // The app side: answers every question with `reply(event)`: true, false, or null to leave it open.
  x.reply = () => true;
  const off = app ? gate.connect(async (ev) => { if (ev.type === "consent_closed") return closed.push(ev); asked.push(ev); await null; const r = await x.reply(ev); if (typeof r === "boolean") gate.settle(ev.consent_id, r, r ? "agreed by click" : "declined"); }) : () => {};
  return { x, gate, sent, asked, closed, off };
}
