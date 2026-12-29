// Every way input reaches an app stops at a payment (src/consent/guard.js), on fake pages only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGES, fakeApp } from "./consent-fakes.js";
import { ConsentGate, withConsentScope } from "../src/consent/index.js";
import { Engine } from "../src/engine.js";
import { frontPlan } from "../src/frontplan.js";
import { runShortcuts } from "../src/agent/native-tools/shortcuts.js";

const A = "Shop";
const declined = (e) => e.code === "payment_declined";

test("an element click on a payment button waits, says amount and payee, and goes through once", async () => {
  for (const [page, label, text] of [["zhPay", "立即支付", "要付款 99 元给蓝山咖啡，同意吗？"], ["enPay", "Place order", "Pay $99 to Blue Hill Coffee. Do you agree?"], ["zhConfirm", "确认", "要付款 99 元给蓝山咖啡，同意吗？"], ["zhRenew", "立即开通", "要付款 30 元订阅，同意吗？"], ["enRenew", "Subscribe", "Subscribe and pay $9.99. Do you agree?"], ["noAmount", "确认付款", "要付款，看不清金额，请核对屏幕。同意吗？"]]) {
    const { x, sent, asked } = fakeApp(PAGES[page]);
    await x.ax(A);
    let before = null;
    x.reply = () => { before = sent.length; return true; };
    await x.click(A, x.at(label));
    assert.equal(before, 0, `${page}: nothing was sent before the answer`);
    assert.deepEqual(asked.map((e) => e.text), [text]);
    assert.deepEqual(sent, [["click", x.at(label)]]);
  }
});

test("a refusal sends nothing, on every input method", async () => {
  const ways = {
    "element click": (x) => x.click(A, x.at("立即支付")), "coordinate click": (x) => x.click(A, x.point("立即支付")), "element token": (x) => x.click(A, `c1:${x.at("立即支付")}`),
    clickPoint: (x) => x.clickPoint(A, [x.point("立即支付")[0] + 10, x.point("立即支付")[1] + 20]), clickText: (x) => x.clickText(A, "立即支付"),
    Return: (x) => x.key(A, "Return"), space: (x) => x.key(A, "space"), "cmd+Return": (x) => x.key(A, "cmd+Return"), "typed line break": (x) => x.type(A, "99\n"),
    "helper click": (x) => x.client.call("click", { app: A, target: x.at("立即支付") }), "helper key": (x) => x.client.call("key", { app: A, key: "Return" }),
    "double click": (x) => x.click(A, x.at("立即支付"), { count: 2 }), "long press": (x) => x.click(A, x.at("立即支付"), { holdMs: 1500 }),
  };
  for (const [name, go] of Object.entries(ways)) {
    const { x, sent, asked } = fakeApp(PAGES.zhPay);
    x.reply = () => false;
    await x.ax(A);
    await assert.rejects(go(x), declined, name);
    assert.equal(asked.length, 1, name);
    assert.deepEqual(sent, [], name);
  }
});

test("slide to pay is a payment; other drags are not", async () => {
  const slide = fakeApp({ title: "支付", url: "", lines: ["text ¥99.00", "text 支付方式", "text 向右滑动确认支付"] });
  slide.x.reply = () => false;
  await assert.rejects(slide.x.drag(A, [50, 60], [200, 60]), declined);
  const map = fakeApp(PAGES.zhPay);
  await map.x.ax(A);
  await map.x.drag(A, [50, 60], [200, 60]);
  assert.equal(map.asked.length, 0);
});

test("what is not a payment is never asked about", async () => {
  const free = [["zhPay", (x) => x.click(A, x.at("取消"))], ["zhPay", (x) => x.click(A, x.at("微信支付"))], ["zhPay", (x) => x.click(A, x.at("服务条款"))], ["zhPay", (x) => x.key(A, "Tab")], ["zhPay", (x) => x.key(A, "Escape")], ["zhPay", (x) => x.type(A, "请少冰")], ["zhPay", (x) => x.scroll(A, 1, "down")],
    ["article", (x) => x.click(A, x.at("支付方式"))], ["article", (x) => x.click(A, x.at("继续"))], ["article", (x) => x.click(A, x.at("支付设置"))], ["article", (x) => x.key(A, "Return")], ["article", (x) => x.click(A, x.point("继续"))],
    ["news", (x) => x.click(A, x.at("Subscribe"))], ["news", (x) => x.click(A, x.at("OK"))], ["news", (x) => x.key(A, "Return")]];
  for (const [page, go] of free) {
    const { x, asked, sent } = fakeApp(PAGES[page]);
    await x.ax(A); await go(x);
    assert.equal(asked.length, 0, `${page} ${go}`); assert.equal(sent.length, 1);
  }
});

test("a coordinate click keeps the caller's pixel space, and works where the window has no elements", async () => {
  const { x, asked, sent } = fakeApp(PAGES.zhPay, { thin: true });
  await x.ax(A);
  const p = x.point("立即支付");
  await x.click(A, p);
  assert.equal(asked[0].text, "要付款 99 元给蓝山咖啡，同意吗？");
  assert.deepEqual(sent, [["click", p]]);
  assert.deepEqual(x.sizes.get(A), { width: 500, height: 400 });
  assert.deepEqual(x.windows.get(A), { id: 7 });
});

test("a page that turned into a checkout after it was read is still caught", async () => {
  const { x, asked } = fakeApp({ ...PAGES.zhConfirm, title: "订单", lines: ["text 地址", "text 上海", "text 电话", "text 备注", "text 无", "text x", "button 确认"] });
  await x.ax(A);
  await x.click(A, x.at("确认")); // the address step
  x.page = { ...PAGES.zhConfirm, lines: ["text 付款给 蓝山咖啡", "text ¥99.00", "text 支付方式", "text 零钱", "text x", "text y", "button 确认"] };
  x.reply = () => false;
  await assert.rejects(x.click(A, 7), declined); // same button, no new reading in between
  assert.equal(asked.length, 1);
});

test("a changed amount is asked again, a changed page is not paid", async () => {
  const { x, asked, sent } = fakeApp(PAGES.zhPay);
  await x.ax(A);
  x.reply = () => { if (asked.length === 1) x.page = { ...PAGES.zhPay, lines: PAGES.zhPay.lines.map((l) => l.replace("99.00", "199.00")) }; return true; };
  await x.click(A, x.at("立即支付"));
  assert.deepEqual(asked.map((e) => e.text), ["要付款 99 元给蓝山咖啡，同意吗？", "付款内容变了，要付款 199 元给蓝山咖啡，同意吗？"]);
  assert.equal(sent.length, 1);

  const gone = fakeApp(PAGES.zhPay);
  await gone.x.ax(A);
  gone.x.reply = () => { gone.x.page = PAGES.article; return true; };
  await assert.rejects(gone.x.click(A, gone.x.at("立即支付")), /page changed/);
  assert.deepEqual(gone.sent, []);

  const jitter = fakeApp(PAGES.zhPay);
  await jitter.x.ax(A);
  let n = 100;
  jitter.x.reply = () => { n++; jitter.x.page = { ...PAGES.zhPay, lines: PAGES.zhPay.lines.map((l) => (l.includes("¥") ? `text ¥${n}` : l)) }; return true; };
  await assert.rejects(jitter.x.click(A, jitter.x.at("立即支付")), declined);
  assert.equal(jitter.asked.length, 3); assert.deepEqual(jitter.sent, []);
});

test("elements renumbered while the user was asked: the agreed button is found, old numbers are refused", async () => {
  const { x, sent } = fakeApp(PAGES.zhPay);
  await x.ax(A);
  const old = x.at("立即支付");
  x.reply = () => { x.shift = 2; return true; };
  await x.click(A, old, { captureId: "c1" });
  assert.deepEqual(sent, [["click", old + 2]]);
  await assert.rejects(x.click(A, old), /renumbered/);
  await x.ax(A);
  await x.click(A, x.at("取消"));
  assert.equal(sent.length, 2);
});

test("one agreement is one payment: the second click asks again", async () => {
  const { x, asked } = fakeApp(PAGES.zhPay);
  await x.ax(A); await x.click(A, x.at("立即支付"));
  await x.ax(A); await x.click(A, x.at("立即支付"));
  assert.equal(asked.length, 2);
});

test("a batch stops at the payment, and the steps before it have run", async () => {
  const { x, sent } = fakeApp(PAGES.zhPay);
  x.reply = () => false;
  await x.ax(A);
  const r = await new Engine(x, {}, { pollMs: 1 }).plan({ app: A, steps: [{ type: "少冰" }, { click: x.at("立即支付") }, { key: "Tab" }], state: "none" });
  assert.equal(r.ok, false); assert.equal(r.failed.i, 1); assert.equal(r.failed.payment.reason, "declined");
  assert.deepEqual(sent, [["type", "少冰"]]);
});

test("the foreground route asks before it brings the app forward", async () => {
  const { x } = fakeApp(PAGES.zhConfirm), log = [];
  x.frontSession = async () => { log.push("front"); return { click: async () => log.push("click"), key: async () => log.push("key"), type: async () => log.push("type"), end: async () => {} }; };
  x.reply = () => false;
  const engine = new Engine(x, {}, { pollMs: 1 });
  const r = await frontPlan(engine, { app: A, steps: [{ click: x.point("确认") }], state: "none" });
  assert.equal(r.failed.payment.reason, "declined"); assert.deepEqual(log, []);
  x.reply = () => true;
  const again = (run) => withConsentScope({ run }, () => frontPlan(engine, { app: A, steps: [{ click: x.point("确认") }], state: "none" }));
  await again("r2"); // the user asks for it anew: another run is asked about again
  assert.deepEqual(log, ["front", "click"]);
});

test("a chat that talks about money is not a checkout page", async () => {
  const { x, asked } = fakeApp(PAGES.chat, { thin: true });
  x.laneKey = async () => "pid:2";
  for (const app of ["com.tencent.xinWeChat", "com.tencent.qq"]) { await x.ax(app); await x.key(app, "Return"); }
  assert.equal(asked.length, 0);
});

test("a Shortcut named as a payment waits; others run", async () => {
  const { gate, x } = fakeApp(PAGES.zhPay), ran = [];
  const run = async (_c, args) => { ran.push(/run shortcut "([^"]+)"/.exec(args.join(" "))?.[1]); return ""; };
  x.reply = () => false;
  await assert.rejects(runShortcuts({ action: "run", name: "给房东转账" }, { run, rt: { consent: gate } }), declined);
  await runShortcuts({ action: "run", name: "打开台灯" }, { run, rt: { consent: gate } });
  assert.deepEqual(ran, ["打开台灯"]);
});

test("while a question is open no agent input reaches OpenSkydive itself", async () => {
  const { x, sent, gate } = fakeApp(PAGES.zhPay);
  await x.ax(A);
  let own = null;
  x.reply = async () => { own = await x.click("fun.brezza.openskydive.app", [10, 10]).catch((e) => e.message); return false; };
  await assert.rejects(x.click(A, x.at("立即支付")), declined);
  assert.match(own, /asking the user about a step/); assert.deepEqual(sent, []); assert.equal(gate.pending, false);
});

test("a run stopped during the question, or no app to ask, pays nothing", async () => {
  const { x, sent, closed } = fakeApp(PAGES.zhPay), ctl = new AbortController();
  await x.ax(A);
  x.reply = () => { ctl.abort(new Error("stopped by the user")); return null; };
  await assert.rejects(withConsentScope({ run: "r1", signal: ctl.signal, words: "buy it" }, () => x.click(A, x.at("立即支付"))), (e) => declined(e) && e.payment.reason === "stopped" && e.payment.lang === "en");
  assert.equal(closed[0].reason, "stopped");
  const alone = fakeApp(PAGES.zhPay, { app: false, gate: new ConsentGate({ appWaitMs: 5 }) });
  await alone.x.ax(A);
  await assert.rejects(alone.x.click(A, alone.x.at("立即支付")), (e) => e.payment.reason === "unavailable");
  assert.deepEqual([...sent, ...alone.sent], []);
});
