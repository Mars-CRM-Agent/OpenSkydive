// Hotword echo (src/voice/echo.js) and the on-device phrase list (names.js localPhrases).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isHotwordEcho, hotwordWords } from "../src/voice/echo.js";
import { localPhrases, phrasesWithNames, BUILTIN_NAMES } from "../src/voice/names.js";

const HW = phrasesWithNames("");

// Texts on-device Qwen3-ASR gave for one AISHELL-1 sentence each (2026-12-25, Mac and Windows).
const ECHOES = [
  "Temu 拼多多 淘宝 天猫 京东 抖音 快手 小红书 微信 企业微信 钩钉 飞书 支付宝 闲鱼 美团 马拉多 个哩哔哩 B站 知乎 微博 百度 高德地图 剪映 豆包 Shopee Lazada TikTok Amazon Shopify WhatsApp Telegram YouTube ChatGPT Gemini Excel Word PowerPoint Outlook Notion Figma Canva",
  "淘宝、天猫、京东、抖音、快手、小红书、微信、企业微信、钉钉、飞书、支付宝、闲鱼、美团、饿了么、哔哩哔哩、B站、知乎、微博、百度、高德地图、剪映、豆包、Shopee、Lazada、TikTok、Amazon、Shopify、WhatsApp、Telegram、YouTube、ChatGPT、Gemini、Excel、Word、PowerPoint、Outlook、Notion、Figma、Canva。",
];

test("a take that is the hotword list is an echo", () => {
  for (const t of ECHOES) assert.equal(isHotwordEcho(t, HW), true, t.slice(0, 20));
});

test("commands that name a few apps are not an echo", () => {
  for (const t of ["打开微信、钉钉、飞书和企业微信", "在淘宝、京东和拼多多上比一下这双鞋的价格", "打开 Excel 把表格发到微信",
    "Temu 拼多多 淘宝 天猫", "卢卡斯亚库比泽克", "", "open Figma and Canva, then share it on WhatsApp"]) {
    assert.equal(isHotwordEcho(t, HW), false, t);
  }
});

test("a short user vocabulary never counts as an echo", () => {
  assert.equal(isHotwordEcho("Orca Figma Excel", "Orca,Figma,Excel"), false);
  assert.deepEqual(hotwordWords(" a, b ,a,,c"), ["a", "b", "c"]);
});

test("on-device models get the user's words and the built-in names; =0 keeps the user's only", () => {
  const off = { OPENSKYDIVE_LOCAL_BUILTIN_NAMES: "0" };
  assert.equal(localPhrases("Orca, 淘宝,orca,,Figma", off), "Orca,淘宝,Figma");
  assert.equal(localPhrases("", off), "");
  const all = localPhrases("Orca", {}).split(",");
  assert.equal(all[0], "Orca");
  assert.equal(all.length, 1 + BUILTIN_NAMES.length);
});
