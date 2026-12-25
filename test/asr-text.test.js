import test from "node:test";
import assert from "node:assert/strict";
import { asrText, EXIT_HOTWORDS, padShort, plainExit, vocabularyEcho } from "../src/voice/asr-text.js";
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

test("an exit word said again and again is speech, the exit words alone stay an echo", () => {
  const hot = [...EXIT_HOTWORDS, "Excel", "Orca"].join(",");
  assert.equal(vocabularyEcho("停止停止停止", hot), false);
  assert.equal(vocabularyEcho("退出，退出，退出。", hot), false);
  assert.equal(exitCommand("退出，退出，退出。"), "voice");
  assert.equal(vocabularyEcho("退出 不用了 停止 关闭 结束 exit stop never mind close cancel", hot), true);
});

test("a short take gets silence on both sides, a long one is left as it is", () => {
  const rate = 16000, take = Float32Array.from({ length: rate / 2 }, () => 0.5);
  const out = padShort(take, rate);
  assert.equal(out.length, rate * 1.5);
  assert.equal(out[rate * 0.3 - 1], 0);
  assert.equal(out[rate * 0.3], 0.5);
  assert.equal(out[rate * 0.8 - 1], 0.5);
  assert.equal(out[rate * 0.8], 0);
  const long = new Float32Array(rate * 2);
  assert.equal(padShort(long, rate), long);
});

test("an echo with a misspelled or cut-off word is still the vocabulary, not speech", () => {
  const hot = ["退出", "不用了", "停止", "关闭", "结束", "exit", "stop", "Temu", "拼多多", "淘宝", "天猫", "京东", "抖音", "快手", "小红书", "微信", "钉钉", "飞书", "美团", "饿了么", "哔哩哔哩"].join(",");
  // Seen on a test Mac, 2026-12-25: "饿了么" came back as "马了么", and the take went to the agent as an instruction.
  assert.equal(vocabularyEcho("退出。不用了，停止。关闭。结束。exit stop Temu 拼多多 淘宝 天猫 京东 抖音 快手 小红书 微信 钉钉 飞书 美团 马了么 哔哩哔哩", hot), true);
  assert.equal(vocabularyEcho("打开微信、钉钉和飞书发消息", hot), false);
  assert.equal(vocabularyEcho("在淘宝和京东上比一下这个价格", hot), false);
});

test("a known mishearing of an exit word said alone is read as that word; anything longer is left as it is", () => {
  assert.equal(plainExit("跪出。"), "退出。");
  assert.equal(plainExit("贵出"), "退出。");
  assert.equal(plainExit("跪出来"), "跪出来");
  assert.equal(plainExit("你好。"), "你好。");
});
