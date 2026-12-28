// Words heard while a payment question is open that change the order (item 1152, src/consent/change): the accepted
// prompt, page-line filter and context stay as accepted; the judge's verdicts; the gate's answers. Made-up numbers only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BOX_PROMPT } from "../src/consent/change/prompt.js";
import { safeLine } from "../src/consent/change/lines.js";
import { changeContext } from "../src/consent/change/context.js";
import { judgeChange, changeModels } from "../src/consent/change/judge.js";
import { ConsentGate, PaymentDeclined, withConsentScope, EDITS } from "../src/consent/gate.js";
import { paymentStop } from "../src/consent/index.js";
import { SpeechLog } from "../src/voice/speech-log.js";

const INFO = { text: "要付款 99 元给蓝山咖啡，同意吗？", lang: "zh-Hans", action: "pay", amount: { value: 99, currency: "¥" }, payee: "蓝山咖啡", app: "Shop", mark: "m1", why: "pay", title: "确认订单", lines: ["拿铁 x1 ¥99.00", "联系电话 138 1234 5678", "确认支付"] };
const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms));

test("the prompt is the one accepted on 2026-12-28: a change to it needs a new acceptance run", () => {
  assert.equal(createHash("sha256").update(BOX_PROMPT).digest("hex"), "e7abc2af0c3676ea8e788cfd7e3d0ff7b692c66af5c137bf00c8bcc050b98ad2");
});

test("page lines that may identify a card, a phone, a code or an order are never sent, however they are written", () => {
  for (const l of ["4242 4242 4242 4242", "Card 4242-4242-4242-4242", "4242.4242.4242.4242", "４２４２ ４２４２ ４２４２ ４２４２",
    "联系电话 138 1234 5678", "电话 138-1234-5678", "Tel 138.1234.5678", "１３８１２３４５６７８", "**** 4242", "•••• 4242", "支付卡 ●●●● 0000",
    "验证码 482913", "动态码：００１２３４", "Order 20261228001", "订单号 2026 1228 0001", "Card ending 4242", "招商银行 尾号 1234", "Password: hunter2", "CVV 123"]) assert.equal(safeLine(l), false, l);
  for (const l of ["合计 ¥1,299.00", "Total $1299.00", "小计 ¥38", "大床房 1 晚 2026-12-29", "2026/12/30 19:30 场", "2026年12月30日",
    "座位 12排08号", "麻辣牛肉面 x1 ¥38.00", "送至：幸福路 88 号 2 栋 1502 室", "Pay now", "确认支付"]) assert.equal(safeLine(l), true, l);
});

test("what the judge reads: the user's words, the app and page, the page lines that may be sent, the question", () => {
  assert.equal(changeContext({ said: ["帮我在 Shop 买一杯拿铁并付款"], app: "Shop", title: "确认订单", lines: INFO.lines, question: INFO.text }, "换成大杯"),
    "Task in progress (the user's words): 帮我在 Shop 买一杯拿铁并付款\nPaying in: Shop (page: 确认订单)\nPage text: 拿铁 x1 ¥99.00 | 确认支付\nThe agent's last message to the user: 要付款 99 元给蓝山咖啡，同意吗？\nThe user's latest utterance: 换成大杯");
});

const P = [{ model: "Mars-1.8 Ember" }, { model: "Mars-2.0 Flare" }];
const fake = (by) => (p) => ({ turn: async () => { const r = by[p.model.includes("Ember") ? "ember" : "flare"]; if (r instanceof Error) throw r; return { text: r }; } });
const yes = '{"instruction": true, "reason": "changes the order"}', no = '{"instruction": false, "reason": "room talk"}';

test("the judge: Ember first, Flare confirms a change; a failing first judge leaves it unjudged, a failing confirmer closes", async () => {
  assert.equal((await judgeChange(P, "m", { build: fake({ ember: no }) })).change, false);
  assert.equal((await judgeChange(P, "m", { build: fake({ ember: yes, flare: yes }) })).change, true);
  assert.equal((await judgeChange(P, "m", { build: fake({ ember: yes, flare: no }) })).change, false, "the confirming judge says no change");
  assert.equal((await judgeChange(P, "m", { build: fake({ ember: yes, flare: new Error("timeout") }) })).change, true, "confirming judge failed: closed");
  assert.equal((await judgeChange(P, "m", { build: fake({ ember: new Error("offline") }) })).change, null, "first judge failed: unjudged");
  assert.equal((await judgeChange(P, "m", { build: fake({ ember: "not json" }) })).change, null, "unreadable");
  assert.equal((await judgeChange([], "m")).change, null, "no hosted judge");
  let n = 0; const once = () => ({ turn: async () => (n++ ? { text: no } : { text: "garbled" }) });
  assert.equal((await judgeChange(P, "m", { build: once })).change, false, "an unreadable verdict is asked again");
});

test("only hosted Ember and Flare judge, and only when signed in", () => {
  const providers = [{ name: "openskydive-cloud-ember", model: "Mars-1.8 Ember" }, { name: "openskydive-cloud-flare", model: "Mars-2.0 Flare" }, { name: "local", model: "qwen" }];
  const rt = (token) => ({ cfg: { providers }, account: { store: { load: () => ({ token }) } } });
  assert.deepEqual(changeModels(rt("t")).map((p) => p.model), ["Mars-1.8 Ember", "Mars-2.0 Flare"]);
  assert.deepEqual(changeModels(rt(null)), [], "signed out");
  assert.deepEqual(changeModels(rt("t"), { usable: (p) => !/Flare/.test(p.model) }), [], "no quota or no network for one of them");
});

function open(change, who = {}, clock = { t: 1_000_000 }) {
  const gate = new ConsentGate({ appWaitMs: 5, speech: new SpeechLog(), change, now: () => clock.t }), events = [];
  gate.connect((e) => events.push(e));
  const asked = withConsentScope(who, () => gate.ask(INFO));
  return { gate, events, asked };
}
const ready = async (g) => { await tick(); const id = g.events[0].consent_id; g.gate.asked(id); return id; };

test("words that change the order close the question unpaid and say what the user asked; the run goes on", async () => {
  const g = open(async () => ({ change: true, by: "test" })), id = await ready(g);
  assert.deepEqual(g.gate.heard(id, "再加一块蛋糕", 500), { answer: null, open: true });
  assert.deepEqual(await g.asked, { allowed: false, reason: "edited", words: "再加一块蛋糕" });
  assert.equal(g.events.at(-1).reason, "edited");
  const e = new PaymentDeclined("edited", "zh-Hans", "payment", { words: "再加一块蛋糕" });
  assert.match(e.message, /changed what to pay for, saying: "再加一块蛋糕"/);
  assert.equal(paymentStop([{ failed: { payment: e.payment } }]), null, "a changed order does not end the run");
  assert.match(paymentStop([{ failed: { payment: new PaymentDeclined("declined", "zh-Hans").payment } }]), /没有付款/);
});

test("a yes said while other words are judged, or before the verdict, does not count; one said after it does", async () => {
  let release; const verdict = new Promise((r) => { release = r; }), clock = { t: 1_000_000 };
  const g = open(() => verdict, {}, clock), id = await ready(g);
  clock.t += 2000; g.gate.heard(id, "嗯那个", 500);
  clock.t += 500; assert.deepEqual(g.gate.heard(id, "同意", 200, { sounds: [[200, 100]] }), { answer: null, open: true }, "while judging");
  clock.t += 1000; release({ change: false, by: "test" }); await tick();
  clock.t += 500; assert.deepEqual(g.gate.heard(id, "同意", 2000, { sounds: [[2000, 100]] }), { answer: null, open: true }, "begun before the verdict");
  clock.t += 12_000; // long after the other words and the verdict
  assert.deepEqual(g.gate.heard(id, "同意", 300, { sounds: [[300, 100]] }), { answer: null, open: true, step: "amount" }, "a yes opens the amount step");
  clock.t += 2000;
  assert.deepEqual(g.gate.heard(id, "九十九", 300, { sounds: [[300, 100]] }), { answer: true, open: false });
  assert.deepEqual(await g.asked, { allowed: true, reason: "agreed by voice and amount" });
});

test("no judge or no verdict: the spoken yes is off, the app says to use the buttons, a click still answers, a no still counts", async () => {
  for (const change of [() => null, async () => ({ change: null, why: "offline" })]) {
    const g = open(change), id = await ready(g);
    g.gate.heard(id, "嗯那个", 500); await tick();
    assert.ok(g.events.some((e) => e.type === "consent_note" && e.note === "buttons" && e.consent_id === id));
    await tick(5);
    assert.deepEqual(g.gate.heard(id, "同意", 0, { sounds: [[0, 100]] }), { answer: null, open: true });
    assert.equal(g.gate.settle(id, true, "agreed by click", { source: "click" }), true);
    assert.deepEqual(await g.asked, { allowed: true, reason: "agreed by click" });
  }
  const g = open(() => null), id = await ready(g);
  g.gate.heard(id, "嗯那个", 500);
  assert.deepEqual(g.gate.heard(id, "不同意", 0), { answer: false, open: false });
  assert.equal((await g.asked).reason, "declined");
});

test("the question heard back is not judged; a refusal while judging still counts", async () => {
  let calls = 0; const g = open(() => { calls++; return new Promise(() => {}); }), id = await ready(g);
  g.gate.heard(id, "要付款 99 元给蓝山咖啡，同意吗？", 500);
  assert.equal(calls, 0);
  g.gate.heard(id, "等一下", 500); assert.equal(calls, 1);
  assert.deepEqual(g.gate.heard(id, "不同意", 0), { answer: false, open: false });
});

test(`asked again ${EDITS} times after changes: the next question takes the buttons only, nothing is judged`, async () => {
  let calls = 0; const g = open(async () => { calls++; return { change: true }; }, { run: "r1", edits: { n: EDITS } }), id = await ready(g);
  assert.equal(g.events[0].voice, false);
  g.gate.heard(id, "再加一杯", 500);
  assert.equal(calls, 0);
  await tick(5);
  assert.deepEqual(g.gate.heard(id, "同意", 0, { sounds: [[0, 100]] }), { answer: null, open: true });
  g.gate.settle(id, false, "declined by click", { source: "click" });
  const who = { run: "r2", edits: { n: 0 } }, h = open(async () => ({ change: true }), who), hid = await ready(h);
  h.gate.heard(hid, "再加一杯", 500); await h.asked;
  assert.equal(who.edits.n, 1, "each change counts toward the run's limit");
});

test("words typed into the run while its payment is asked change the order too; another run's words do not", async () => {
  const g = open(async () => ({ change: false }), { run: "r1", edits: { n: 0 } }), id = await ready(g);
  assert.equal(g.gate.edit("r2", "改成两杯"), false, "another run");
  assert.equal(g.gate.pending, true);
  assert.equal(g.gate.edit("r1", "改成两杯"), true);
  assert.deepEqual(await g.asked, { allowed: false, reason: "edited", words: "改成两杯" });
  assert.equal(g.gate.edit("r1", "再加一杯"), false, "nothing open");
  assert.equal(g.events.findLast((e) => e.consent_id === id).reason, "edited");
});

test("OPENSKYDIVE_CHANGE_JUDGE=off (field tests) leaves no judge, as when none can be used", () => {
  const rt = { cfg: { providers: [{ name: "openskydive-cloud-ember", model: "Mars-1.8 Ember" }, { name: "openskydive-cloud-flare", model: "Mars-2.0 Flare" }] }, account: { store: { load: () => ({ token: "t" }) } } };
  process.env.OPENSKYDIVE_CHANGE_JUDGE = "off";
  try { assert.deepEqual(changeModels(rt), []); } finally { delete process.env.OPENSKYDIVE_CHANGE_JUDGE; }
  assert.equal(changeModels(rt).length, 2);
});

// The amount step (step.js) after a spoken yes, with the change judge: one box, both rules.
async function inStep(change) {
  const clock = { t: 1_000_000 }, g = open(change, {}, clock), id = await ready(g);
  clock.t += 3000; g.gate.heard(id, "同意", 300, { sounds: [[300, 100]] });
  assert.ok(g.gate.current.step, "a spoken yes opens the amount step");
  return { ...g, id, clock };
}

test("in the amount step, words that change the order close the question unpaid", async () => {
  const g = await inStep(async () => ({ change: true }));
  g.clock.t += 1000; g.gate.heard(g.id, "再加一块蛋糕", 300);
  assert.deepEqual(await g.asked, { allowed: false, reason: "edited", words: "再加一块蛋糕" });
});

test("in the amount step, an amount said while other words are judged does not count; the buttons still pay", async () => {
  let release; const g = await inStep(() => new Promise((r) => { release = r; }));
  g.clock.t += 1000; g.gate.heard(g.id, "那个", 300);
  g.clock.t += 500; assert.equal(g.gate.heard(g.id, "九十九", 200, { sounds: [[200, 100]] }).answer, null, "while judging");
  release({ change: false }); await tick();
  assert.equal(g.gate.settle(g.id, true, "agreed by click", { source: "click" }), true);
  assert.equal((await g.asked).allowed, true);
});

test("in the amount step with no judge, spoken answers are off: the amount does not count, a click does", async () => {
  const g = await inStep(() => null);
  g.clock.t += 1000; g.gate.heard(g.id, "那个", 300);
  assert.ok(g.events.some((e) => e.type === "consent_note" && e.note === "buttons"));
  g.clock.t += 5000; assert.equal(g.gate.heard(g.id, "九十九", 200, { sounds: [[200, 100]] }).answer, null);
  g.gate.settle(g.id, true, "agreed by click", { source: "click" });
  assert.equal((await g.asked).reason, "agreed by click");
});

test("a change the judge missed, then a lone yes: the old amount is not paid, the amount step asks for it", async () => {
  const clock = { t: 1_000_000 }, g = open(async () => ({ change: false }), {}, clock), id = await ready(g);
  clock.t += 2000; g.gate.heard(id, "给出答案", 500);
  await tick(5); clock.t += 12_000;
  assert.deepEqual(g.gate.heard(id, "同意", 300, { sounds: [[300, 100]] }), { answer: null, open: true, step: "amount" });
  g.gate.settle(id, false, "no amount");
  assert.equal((await g.asked).allowed, false);
});
