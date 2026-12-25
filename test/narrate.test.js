import { test } from "node:test";
import assert from "node:assert/strict";
import { briefAnswer, speechLang } from "../src/agent/narrate.js";

test("the spoken language follows the words, not the UI", () => {
  assert.equal(speechLang("打开计算器"), "zh-Hans");
  assert.equal(speechLang("打開計算機"), "zh-Hant");
  assert.equal(speechLang("open Calculator"), "en");
  assert.equal(speechLang("123", "zh-Hans"), "zh-Hans");
});

test("answers are cut to their first sentences, without markdown or links", () => {
  assert.equal(briefAnswer("**完成**，结果是 `42`。"), "完成 ，结果是 42 。");
  const long = "已经打开相册。我找到了 12 张照片，其中 3 张是昨天拍的。" + "后面还有很长的说明。".repeat(12);
  const cut = briefAnswer(long);
  assert.ok(cut.startsWith("已经打开相册。我找到了 12 张照片，其中 3 张是昨天拍的。") && cut.length <= 60 && cut.endsWith("。"), cut);
  assert.ok(briefAnswer("See [the page](https://example.com/x). " + "Long text here. ".repeat(30)).startsWith("See the page."));
  assert.ok(briefAnswer("Long text. ".repeat(40)).length <= 120);
  assert.equal(briefAnswer("Error: the model refused"), "the model refused");
});
