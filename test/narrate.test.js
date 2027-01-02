import { test } from "node:test";
import assert from "node:assert/strict";
import { briefAnswer, speechLang, answerLang, normalizeUiLang } from "../src/agent/narrate.js";

test("the spoken language follows the words, not the UI", () => {
  assert.equal(speechLang("打开计算器"), "zh-Hans");
  assert.equal(speechLang("打開計算機"), "zh-Hant");
  assert.equal(speechLang("算一下 1+1", "zh-Hant"), "zh-Hant");
  assert.equal(speechLang("打开计算器", "zh-Hant"), "zh-Hans");
  assert.equal(speechLang("open Calculator"), "en");
  assert.equal(speechLang("123", "zh-Hans"), "zh-Hans");
});

test("answerLang honors zh-Hant UI for any Chinese instruction while keeping English", () => {
  assert.equal(normalizeUiLang("zh-Hant"), "zh-Hant");
  assert.equal(normalizeUiLang("zh_TW"), "zh-Hant");
  assert.equal(normalizeUiLang("zh-Hans"), "zh-Hans");
  assert.equal(normalizeUiLang("en-US"), "en");
  assert.equal(answerLang("請幫我計算 12+44 等於多少", "zh-Hant"), "zh-Hant");
  assert.equal(answerLang("12加44是多少", "zh-Hant"), "zh-Hant");
  assert.equal(answerLang("请帮我计算 12+44 等于多少", "zh-Hant"), "zh-Hant");
  assert.equal(answerLang("What is 12 + 44?", "zh-Hant"), "en");
  assert.equal(answerLang("请帮我计算 12+44 等于多少", "zh-Hans"), "zh-Hans");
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

test("a long first sentence is spoken to its end, up to twice the limit", () => {
  const zh = "我已经在相册里找到了昨天下午拍摄的全部照片，一共有十二张，其中三张是在公园里拍的，另外九张是在家里给猫拍的，都已经选中了。";
  assert.equal(briefAnswer(zh + "后面还有说明。".repeat(5)), zh);
  const en = "I found every photo you took yesterday afternoon in the library, twelve in all, three from the park and nine of the cat at home.";
  assert.equal(briefAnswer(en + " More notes follow here.".repeat(4)), en);
  const endless = briefAnswer("很长的一段话，".repeat(40));
  assert.ok(endless.length <= 121 && endless.endsWith("…"), endless);
});
