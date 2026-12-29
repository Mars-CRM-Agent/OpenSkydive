// The voice-echo bench's labels (bench/voice-echo/score.js whose): room speech never counts as the user's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { whose } from "../bench/voice-echo/score.js";

const trial = { user: "把屏幕亮度调低一点", line: "我把音量调到了百分之五十。" };

test("the user's words with an ASR slip or a filler stay the user's", () => {
  assert.equal(whose("屏幕亮度调低一点。", trial), "user");
  assert.equal(whose("呃，把屏幕亮度调得低一点。", trial), "user");
  assert.equal(whose("在北望路里，新建一条笔记。", { user: "在备忘录里新建一条笔记", line: null }), "user");
});

test("the line coming back is echo", () => {
  assert.equal(whose("音量调到了百分之五十。", trial), "echo");
});

test("an earlier line coming back before the user is not room", () => {
  const lines = ["The file has been renamed to budget final."];
  assert.equal(whose("has been renamed to budget final. 确实。把屏幕亮度调低一点。", trial, lines), "user");
});

test("someone else speaking, alone or just before the user, is room", () => {
  assert.equal(whose("楼下的快递到了你去拿一下。", trial), "room");
  assert.equal(whose("楼下的快递到了你去拿一下。把屏幕亮度调低一点。", trial), "room");
});
