// The amount step after a spoken yes to a payment (src/consent/step.js): nothing is paid on "同意" alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConsentGate } from "../src/consent/gate.js";

const INFO = { text: "要付款 99 元给蓝山咖啡，同意吗？", lang: "zh-Hans", action: "pay", amount: { value: 99, currency: "¥" }, payee: "蓝山咖啡", app: "Shop", mark: "m1", why: "pay" };
const tick = () => new Promise((r) => setTimeout(r, 1));
const own = [[500, 100]]; // the app heard sound from 0.5 s to 0.1 s ago: the words on their own

// An open question, played and finished; then a counted yes. Returns the clock, the events and the answer.
async function stepOpen(info = INFO, opts = {}) {
  let now = 1000;
  const events = [], gate = new ConsentGate({ appWaitMs: 5, now: () => now, change: async () => ({ change: false }), ...opts }); // other words: no change
  gate.connect((e) => events.push(e));
  const answer = gate.ask(info);
  await tick();
  const id = events[0].consent_id;
  gate.asked(id);
  now = 5000;
  const r = gate.heard(id, "同意。", 500, { sounds: own });
  return { gate, events, answer, id, r, at: (t) => (now = t) };
}

test("a spoken yes opens the amount step; the amount said on its own pays", async () => {
  const { gate, events, answer, id, r, at } = await stepOpen();
  assert.deepEqual(r, { answer: null, open: true, step: "amount" });
  const step = events.find((e) => e.type === "consent_step");
  assert.deepEqual({ ...step, expires_in: undefined }, { type: "consent_step", consent_id: id, step: "amount", amount: { value: 99, currency: "¥" }, amount_text: "99 元", voice: true, expires_in: undefined, retry: null });
  assert.equal(step.expires_in, 10);
  at(7000);
  assert.deepEqual(gate.heard(id, "九十九", 500, { sounds: own }), { answer: true, open: false });
  assert.deepEqual(await answer, { allowed: true, reason: "agreed by voice and amount" });
});

test("the amount as recognizers write it confirms", async () => {
  for (const said of ["99元。", "九十九块。", "¥99", "99", "九十九块钱", "九十九元整".slice(0, 4)]) {
    const { gate, answer, id, at } = await stepOpen();
    at(7000);
    assert.equal(gate.heard(id, said, 500, { sounds: own }).answer, true, said);
    assert.equal((await answer).reason, "agreed by voice and amount", said);
  }
});

test("any refusal in the step closes the box unpaid", async () => {
  for (const said of ["不，九十九", "不要付九十九", "取消", "不同意", "算了", "别付了", "no", "don't pay"]) {
    const { gate, answer, id, at } = await stepOpen();
    at(7000);
    assert.deepEqual(gate.heard(id, said, 500, { sounds: own }), { answer: false, open: false }, said);
    assert.deepEqual(await answer, { allowed: false, reason: "declined" }, said);
  }
});

test("a different or unclear amount asks again and pays nothing", async () => {
  const { gate, events, answer, id, at } = await stepOpen();
  at(7000);
  for (const [said, why] of [["九十八", "different"], ["九十九美元", "different"], ["九十九太贵", "unclear"], ["同意", "unclear"], ["九九", "unclear"]]) {
    assert.deepEqual(gate.heard(id, said, 500, { sounds: own }), { answer: null, open: true, step: "amount" }, said);
    assert.equal(events.at(-1).retry, why, said);
  }
  await new Promise((r) => setTimeout(r, 2)); at(11_000); // the other words were judged (no change) before the amount
  assert.equal(gate.heard(id, "九十九", 500, { sounds: own }).answer, true);
  assert.equal((await answer).allowed, true);
});

test("speech that began before the step, such as the question's echo, is not read", async () => {
  const { gate, events, answer, id, at } = await stepOpen();
  at(5200);
  assert.deepEqual(gate.heard(id, "九十九", 900, { sounds: [[900, 100]] }), { answer: null, open: true, step: "amount" }, "began before the step");
  assert.equal(events.at(-1).retry, "early");
  at(5600);
  assert.equal(gate.heard(id, "九十九").answer, null, "no start time: 1.2 s must have passed");
  gate.settle(id, false, "test over");
  assert.equal((await answer).allowed, false);
});

test("the amount must be said on its own: other speech just before it does not count", async () => {
  const { gate, events, answer, id, at } = await stepOpen();
  at(8000);
  assert.equal(gate.heard(id, "九十九", 500, { sounds: [[1500, 1000], [500, 100]] }).answer, null, "other speech 0.5 s before it");
  assert.equal(events.at(-1).retry, "alone");
  at(12_000);
  assert.equal(gate.heard(id, "九十九", 500, { sounds: own }).answer, true);
  assert.equal((await answer).allowed, true);
});

test("no answer in the step cancels unpaid", async () => {
  const { answer } = await stepOpen(INFO, { stepMs: 30 });
  assert.deepEqual(await answer, { allowed: false, reason: "no amount" });
});

test("a click on Pay in the step pays; an amount the page does not show can only be clicked", async () => {
  const a = await stepOpen();
  assert.equal(a.gate.settle(a.id, true, "agreed by click"), true);
  assert.deepEqual(await a.answer, { allowed: true, reason: "agreed by click" });
  const b = await stepOpen({ ...INFO, amount: null, text: "要付款给蓝山咖啡，看不清金额，请核对屏幕。同意吗？" });
  assert.equal(b.events.find((e) => e.type === "consent_step").voice, false);
  b.at(7000);
  assert.equal(b.gate.heard(b.id, "九十九", 500, { sounds: own }).answer, null);
  assert.equal(b.events.at(-1).retry, "click");
  b.gate.settle(b.id, true, "agreed by click");
  assert.equal((await b.answer).allowed, true);
});

test("a click in the first step pays at once, and a yes to a deletion needs no amount", async () => {
  let now = 1000;
  const events = [], gate = new ConsentGate({ appWaitMs: 5, now: () => now, change: async () => ({ change: false }) });
  gate.connect((e) => events.push(e));
  const pay = gate.ask(INFO);
  await tick();
  gate.settle(events[0].consent_id, true, "agreed by click");
  assert.deepEqual(await pay, { allowed: true, reason: "agreed by click" });
  assert.equal(events.some((e) => e.type === "consent_step"), false);
  const del = gate.ask({ ...INFO, kind: "delete", mark: "m2", amount: null, text: "要删除 3 个文件，同意吗？" });
  await tick();
  const id = events.findLast((e) => e.type === "consent").consent_id;
  gate.asked(id);
  now = 5000;
  assert.deepEqual(gate.heard(id, "同意删除", 500, { sounds: own }), { answer: true, open: false });
  assert.equal((await del).allowed, true);
});

test("an app that connects during the step sees the step", async () => {
  const { gate, id } = await stepOpen();
  const late = [];
  gate.connect((e) => late.push(e));
  assert.deepEqual(late.map((e) => e.type), ["consent", "consent_step"]);
  gate.settle(id, false, "test over");
});

test("the step's end says why nothing was paid", async () => {
  const { declinedText } = await import("../src/consent/phrase.js");
  assert.equal(declinedText("no amount", "zh-Hans"), "没有付款：10 秒内没有说出或点击确认金额，任务已停下。");
  assert.match(declinedText("no amount", "en"), /not confirmed within 10 seconds/);
});
