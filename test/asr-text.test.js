import test from "node:test";
import assert from "node:assert/strict";
import { asrText, vocabularyEcho } from "../src/voice/asr-text.js";
import { exitCommand } from "../src/agent/exitcmd.js";

test("Qwen3-ASR framing is dropped, so the words alone reach the exit check", () => {
  assert.equal(asrText("language Chinese<asr_text>退出。"), "退出。");
  assert.equal(asrText("语言类型人类<asr_text>退出。"), "退出。");
  assert.equal(exitCommand(asrText("语言类型人类<asr_text>退出。")), "voice");
  assert.equal(asrText("language None<asr_text>"), "");
});

test("plain recognizer text is kept as it is", () => {
  assert.equal(asrText("  打开计算器 "), "打开计算器");
  assert.equal(asrText("1 < 2 > 0"), "1 < 2 > 0");
  assert.equal(asrText(undefined), "");
});

test("an answer made only of the vocabulary list is an echo, not speech", () => {
  const hot = "Agent,Excel,OpenSkydive,鹈鹕,Mars,MarsDataAI,Mars Voice,Orca,Pinterest,Device Hub,文件传输助手,剪映";
  assert.equal(vocabularyEcho("Agent Excel OpenSkydive 鹈鹕 Mars MarsDataAI Mars Voice Orca Pinterest Device Hub 文件传输助手 剪", hot), true);
  assert.equal(vocabularyEcho("退出。", hot), false);
  assert.equal(vocabularyEcho("打开 Excel", hot), false);
  assert.equal(vocabularyEcho("用 Excel 和 Orca 打开 Pinterest 的图片", hot), false);
  assert.equal(vocabularyEcho("Excel Orca Pinterest", ""), false);
});
