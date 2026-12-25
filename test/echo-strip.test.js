// The founder's 2026-12-24 19:33-19:34 takes (v0.1.50): the microphone heard the computer's own lines under, before
// or instead of the user's words. Whole echoes are left out, mixed takes keep only the user's part.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripEcho, preVerdict } from "../src/agent/voicecmd.js";

const said = ["关闭标注。"];

test("a take that starts with its own answer keeps the user's words after it", () => {
  const spoken = ["好的，正在关闭标注", "好的，屏幕上目前没有我添加的标注；如果有临时标注，也会在几秒后自动消失。"];
  const take = "好的，正在关闭标注。好的，屏幕上目前没有我添。不应该点击哪里就出来标注，这个对用户打扰太大了，标注的功能必须是用户唤起了才会有标注。";
  assert.equal(stripEcho(take, spoken, said), "不应该点击哪里就出来标注，这个对用户打扰太大了，标注的功能必须是用户唤起了才会有标注。");
});

test("the user's instruction followed by its acknowledgement keeps the instruction", () => {
  assert.equal(stripEcho("关闭所有标注，好的，这就去办。", ["好的，这就去办"], said), "关闭所有标注，");
});

test("a take made only of its own lines is echo", () => {
  const spoken = ["好的，这就去办", "好的，所有标注都已关闭。"];
  assert.equal(stripEcho("好的，这就去办。好的，所有标注都已关闭。", spoken, [...said, "关闭所有标注，"]), "");
  assert.equal(stripEcho("好的，这就去办。目前我没有工具可。", ["好的，这就去办", "目前我没有工具可以直接修改“点击标注”的系统设置，请您在 OpenSkydive 的设置中手动关闭该功能"], said), "");
  assert.equal(preVerdict("好的，这就去办。好的，所有标注都已关闭。", { spoken, said })?.by, "echo");
});

test("a voice command behind its own words is still the command", () => {
  const spoken = ["好的，这就去办", "好的，请随时告诉我您的其他需求。"];
  const text = stripEcho("好的，这就去办。好的，请随时告诉我您的，请关闭语音反馈。", spoken, said);
  assert.equal(text, "请关闭语音反馈。");
  assert.equal(preVerdict(text, { spoken, said })?.by, "command");
});

test("the user's own words are never cut, even when the computer said them too", () => {
  // "打开相册" was the user's instruction; the computer's "好的，正在打开相册" contains it.
  assert.equal(stripEcho("打开相册。", ["好的，正在打开相册"], ["打开相册"]), "打开相册。");
  // A new request that shares a few characters with the last line is not a run of it.
  assert.equal(stripEcho("关闭所有标注，关闭点击标注功能。", ["好的，所有标注都已关闭。"], said), "关闭所有标注，关闭点击标注功能。");
  assert.equal(stripEcho("打开相册", [], []), "打开相册");
});

test("POST /agent/intent returns the take without its own voice, so the apps send only the user's words", async () => {
  const { createServer } = await import("node:http");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { RunManager } = await import("../src/agent/runs.js");
  const { agentRoute } = await import("../src/agent/http.js");
  const rt = { cfg: { providers: [], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-strip-")) }, run: (fn) => fn(), engine: { x: {} }, log() {} };
  const runs = new RunManager(rt, { planner: () => null });
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const intent = async (body) => (await fetch(`http://127.0.0.1:${srv.address().port}/agent/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  try {
    const mixed = await intent({ text: "关闭所有标注，好的，这就去办。", spoken: ["好的，这就去办"] });
    assert.equal(mixed.instruction, true);
    assert.equal(mixed.text, "关闭所有标注，");
    const command = await intent({ text: "好的，这就去办。请关闭语音反馈。", spoken: ["好的，这就去办"] });
    assert.equal(command.by, "command");
    assert.equal(command.voice_feedback, false);
    assert.equal((await intent({ text: "好的，这就去办。", spoken: ["好的，这就去办"] })).by, "echo");
  } finally { srv.close(); }
});
