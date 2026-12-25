import { test } from "node:test";
import assert from "node:assert/strict";
import { clockLine } from "../src/agent/clock.js";
import { withContext } from "../src/agent/thread.js";

const at = new Date(2026, 11, 25, 21, 7);

test("a message that asks the time or date gets the computer's clock", () => {
  for (const words of ["现在几点了？", "现在是什么时间", "今天几号", "現在幾點", "What time is it?", "what's today's date"]) {
    const line = clockLine(words, at);
    assert.match(line, /^Local time now: 2026-12-25 \(Friday\) 21:07, time zone /, words);
  }
});

test("other messages read as they always did", () => {
  for (const words of ["在计算器里算一下，12乘以8", "打开计算器", "open Notes"]) assert.equal(clockLine(words, at), "");
  assert.equal(withContext("打开计算器", null), "打开计算器");
});

test("a steer that asks the time carries the clock line above the words", () => {
  const s = withContext("现在几点？", null);
  assert.match(s, /^Local time now: .+\n现在几点？$/);
});
