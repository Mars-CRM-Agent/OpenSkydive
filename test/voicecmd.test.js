import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceCommand, isEcho, preVerdict } from "../src/agent/voicecmd.js";

test("voice commands turn spoken feedback off and on", () => {
  for (const s of ["别说话了", "别说了！", "不要再说话了", "闭嘴", "关闭语音", "关闭语音反馈", "把语音播报关了", "關閉語音", "Stop talking.", "be quiet please", "Turn off voice feedback"]) {
    assert.equal(voiceCommand(s), false, s);
  }
  for (const s of ["打开语音反馈", "开启语音播报", "你可以说话了", "Turn on voice feedback", "unmute"]) {
    assert.equal(voiceCommand(s), true, s);
  }
  for (const s of ["打开语音备忘录", "关闭相册", "别说话了，帮我打开微信", "stop", "说话的声音太大了", "open Voice Memos"]) {
    assert.equal(voiceCommand(s), null, s);
  }
});

test("the computer's own words come back as echo; the user's own words do not", () => {
  const spoken = ["好的，正在打开相册"];
  assert.equal(isEcho("好的正在打开相册", spoken, ["打开相册"]), true);
  assert.equal(isEcho("好的，正在打开香侧", spoken, ["打开相册"]), true, "a misheard echo is still echo");
  assert.equal(isEcho("打开相册", spoken, ["打开相册"]), false, "repeating the request is a request");
  assert.equal(isEcho("不对，打开备忘录", spoken, ["打开相册"]), false);
  assert.equal(isEcho("On it, open photos", ["On it: open Photos."], ["Open Photos"]), true);
  assert.equal(isEcho("no, open Notes instead", ["On it: open Photos."], ["Open Photos"]), false);
  assert.equal(isEcho("好的正在打开相册", [], []), false, "nothing was said");
});

test("preVerdict answers commands and echo without a model", () => {
  assert.deepEqual(preVerdict("别说话了"), { instruction: false, reason: "voice feedback off", by: "command", voice_feedback: false });
  assert.equal(preVerdict("好的，正在打开相册", { spoken: ["好的，正在打开相册"], said: ["打开相册"] }).by, "echo");
  assert.equal(preVerdict("改成打开备忘录", { spoken: ["好的，正在打开相册"], said: ["打开相册"] }), null);
  assert.equal(preVerdict("好的，正在打开相册"), null, "no spoken lines: no echo check");
});
