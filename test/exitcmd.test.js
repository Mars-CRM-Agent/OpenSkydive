import { test } from "node:test";
import assert from "node:assert/strict";
import { exitCommand } from "../src/agent/exitcmd.js";
import { preVerdict } from "../src/agent/voicecmd.js";

test("a bare exit word ends this voice session", () => {
  for (const s of ["退出", "退出。", "关闭", "关掉吧", "不用了", "不用了，谢谢", "停止", "停", "停下", "结束", "结束对话", "退出语音", "退出语音模式",
    "算了", "好了，退出吧", "请退出", "别听了", "就这样吧", "先这样", "再见", "拜拜", "關閉", "結束", "不用了。",
    "exit", "Quit.", "stop", "Stop!", "close", "never mind", "Nevermind.", "OK, stop.", "stop listening", "that's all", "goodbye", "cancel", "forget it", "exit please"]) {
    assert.equal(exitCommand(s), "voice", s);
  }
});

test("only naming OpenSkydive quits the app", () => {
  for (const s of ["退出 OpenSkydive", "退出OpenSkydive。", "关闭 Open Sky Dive", "quit OpenSkydive", "Exit open sky dive.", "close OpenSkydive app", "退出整个应用", "退出 opens skydive。"]) {
    assert.equal(exitCommand(s), "app", s);
  }
});

test("an exit with an object of its own, or inside a longer request, is a task", () => {
  for (const s of ["退出 Safari", "退出微信", "关闭这个窗口", "关闭相册", "怎么退出登录", "帮我退出登录", "停止播放音乐", "结束这个会议", "看能不能直接让退出",
    "stop the music", "close Safari", "quit Chrome", "exit full screen", "how do I exit vim", "不用了解这个", "把停止按钮改成红色", "",
    "打开相册，然后关闭微信", "你好"]) {
    assert.equal(exitCommand(s), null, s);
  }
});

test("another voice or chitchat in the same take still exits; a clear new request after a leading exit does not", () => {
  // Restored 12-24 case (another app speaking aloud in the same take) and similar non-request follow-ups.
  assert.equal(exitCommand("退出。我不能直接替你切换。"), "voice");
  assert.equal(exitCommand("退出。抱歉，我无法完成这个操作。"), "voice");
  assert.equal(exitCommand("退出，今天天气真不错"), "voice");
  assert.equal(exitCommand("Stop. I cannot switch that for you."), "voice");
  assert.equal(exitCommand("Stop. Sorry, I can't do that right now."), "voice");
  assert.equal(exitCommand("Stop, how are you doing"), "voice");
  assert.equal(exitCommand("退出，你好"), "voice");
  assert.equal(exitCommand("stop, 你好"), "voice");
  // Trailing exit always exits.
  assert.equal(exitCommand("语音聊天里点一下关闭或挂断按钮，退出"), "voice");
  assert.equal(exitCommand("you can tap the end button, stop"), "voice");
  assert.equal(exitCommand("退出，不用了"), "voice");
  assert.equal(exitCommand("Stop, never mind."), "voice");
  assert.equal(exitCommand("我说，停一下，然后继续"), null, "a middle clause is not enough");
  // Leading exit followed by a clear new user request is a task/steer, not an exit.
  for (const s of [
    "Stop, search for Tokyo instead.",
    "STOP. SEARCH FOR TOKYO. Instead.",
    "Stop, Tokyo instead.",
    "Never mind, open Safari instead.",
    "Cancel, check the weather.",
    "Stop, please save the file first.",
    "Stop, help me find that email.",
    "Quit, actually send it to Bob.",
    "停，改成搜东京",
    "停，改成搜东京。",
    "停止，帮我打开计算器",
    "退出前先帮我保存",
    "退出，先帮我保存",
    "算了，换成美式",
    "不用了，帮我搜一下东京",
    "停下，把字改大一点",
  ]) {
    assert.equal(exitCommand(s), null, s);
  }
});

test("the intent pre-check answers an exit without a model, before the echo check", () => {
  assert.deepEqual(preVerdict("退出"), { instruction: false, reason: "end voice", by: "command", exit: "voice" });
  assert.equal(preVerdict("quit OpenSkydive").exit, "app");
  // The computer just said a line with "停止" in it: the user's "停止" is still the exit, not echo.
  assert.equal(preVerdict("停止", { spoken: ["好的，已经停止播放"], said: [] }).exit, "voice");
  // "关闭语音" stays the voice-feedback switch.
  assert.equal(preVerdict("关闭语音").voice_feedback, false);
  assert.equal(preVerdict("怎么退出登录"), null);
});

test("Mars Voice's \"exodus please\" for \"exit please\" exits only as a whole take", () => {
  for (const s of ["Exodus please.", "exodus", "OK, exodus please", "Exodus, please."]) assert.equal(exitCommand(s), "voice", s);
  for (const s of ["play Exodus", "Exodus is a book", "open the Exodus wallet", "你好。Exodus", "Exodus. 打开计算器", "read the book of exodus please"]) assert.equal(exitCommand(s), null, s);
});
