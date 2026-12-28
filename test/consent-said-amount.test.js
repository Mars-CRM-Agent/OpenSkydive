import { test } from "node:test";
import assert from "node:assert/strict";
import { saidAmount, confirmsAmount } from "../src/consent/said-amount.js";

const v = (t) => saidAmount(t)?.value ?? null;

test("Chinese numerals, with and without yuan words", () => {
  for (const [t, n] of [["九十九", 99], ["九十九元", 99], ["九十九块", 99], ["九十九块钱", 99], ["九十九塊錢", 99], ["十二", 12], ["一百", 100],
    ["一百零五", 105], ["一百五", 150], ["一千二", 1200], ["两万三", 23000], ["一千二百九十九", 1299], ["两块五", 2.5], ["九十九块五", 99.5],
    ["九十九点五", 99.5], ["九十九點五元", 99.5], ["五毛", 0.5], ["两块三毛五", 2.35], ["九十九元五角", 99.5], ["壹佰贰拾", 120], ["1千2百", 1200], ["三万", 30000]])
    assert.equal(v(t), n, t);
});

test("digits as a recognizer writes them: punctuation, thousands, decimals, symbols", () => {
  for (const [t, n] of [["99", 99], ["99。", 99], ["99元。", 99], ["99块。", 99], ["1,299", 1299], ["1,299元", 1299], ["1299.50", 1299.5], ["¥99", 99],
    ["￥99.00", 99], ["$9.99", 9.99], ["99块钱！", 99], ["99 元", 99], ["，99元。", 99]])
    assert.equal(v(t), n, t);
  assert.equal(saidAmount("$9.99").currency, "dollar");
  assert.equal(saidAmount("99元").currency, "CNY");
});

test("other currencies and English", () => {
  for (const [t, n, c] of [["20美元", 20, "USD"], ["20 美金", 20, "USD"], ["15港币", 15, "HKD"], ["10新币", 10, "SGD"], ["30欧元", 30, "EUR"], ["500日元", 500, "JPY"],
    ["ninety nine", 99, null], ["ninety-nine dollars", 99, "dollar"], ["one hundred and twenty", 120, null], ["twelve thousand", 12000, null],
    ["nine dollars and ninety nine cents", 9.99, "dollar"], ["9.99 dollars", 9.99, "dollar"], ["1,299 dollars", 1299, "dollar"], ["twenty euros", 20, "EUR"],
    ["ninety nine point five", 99.5, null], ["us$20", 20, "USD"], ["Ninety-nine.", 99, null]])
    assert.deepEqual(saidAmount(t), { value: n, currency: c }, t);
});

test("anything more than the amount, or a reading that is not certain, is no amount", () => {
  for (const t of ["不要付九十九", "九十九太贵", "不，九十九", "付九十九", "九十九吧", "是九十九", "九九", "一二九九", "nine ninety nine", "pay 99",
    "99 please", "九十九或者一百", "", "同意", "零", "0", "99美元港币", "$20欧元", "十十", "百五"])
    assert.equal(saidAmount(t), null, t);
});

test("an amount confirms only the same value in a currency that fits", () => {
  const asked = (value, currency) => ({ value, currency });
  assert.equal(confirmsAmount(saidAmount("九十九"), asked(99, "¥")), true);
  assert.equal(confirmsAmount(saidAmount("九十九块"), asked(99, "CNY")), true);
  assert.equal(confirmsAmount(saidAmount("九十九块"), asked(99, "¥")), true);
  assert.equal(confirmsAmount(saidAmount("九十八"), asked(99, "¥")), false);
  assert.equal(confirmsAmount(saidAmount("九十九美元"), asked(99, "¥")), false);
  assert.equal(confirmsAmount(saidAmount("9.99 dollars"), asked(9.99, "$")), true);
  assert.equal(confirmsAmount(saidAmount("9.99 dollars"), asked(9.99, "USD")), true);
  assert.equal(confirmsAmount(saidAmount("9.99新币"), asked(9.99, "USD")), false);
  assert.equal(confirmsAmount(saidAmount("九十九块五"), asked(99.5, "CNY")), true);
  assert.equal(confirmsAmount(saidAmount("一千二百九十九"), asked(1299, "CNY")), true);
  assert.equal(confirmsAmount(saidAmount("99"), asked(99, "?")), true);
  assert.equal(confirmsAmount(saidAmount("99元"), asked(99, "?")), false);
  assert.equal(confirmsAmount(saidAmount("99"), null), false);
});
