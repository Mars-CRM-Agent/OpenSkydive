import test from "node:test";
import assert from "node:assert/strict";
import { asrText } from "../src/voice/asr-text.js";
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
