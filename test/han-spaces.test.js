// Spaces a Live model's transcript puts between Chinese characters do not reach the answer the apps show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hanPieces, joinHan } from "../src/agent/han-spaces.js";
import { RealtimeBrain } from "../src/agent/realtime.js";

test("spaces between Chinese characters go; those beside Latin words and numbers stay", () => {
  assert.equal(joinHan("已在右 侧解 答区 画出V-T图 并写 出解 题思路。"), "已在右侧解答区画出V-T图并写出解题思路。");
  assert.equal(joinHan("y 等于 x 的 平方 ， 已经 画好了。"), "y 等于 x 的平方，已经画好了。");
  assert.equal(joinHan("第一行\n第二行 done, and 3 more"), "第一行\n第二行 done, and 3 more");
  assert.equal(joinHan("図を 描きました"), "図を描きました");
});

test("a text in pieces is the same however it is cut", () => {
  const text = "已在 右 侧画 出 s-t 图像 ， speed is 5 m/s 。 完成 了";
  for (let n = 1; n < 9; n++) {
    const add = hanPieces();
    let out = "";
    for (let i = 0; i < text.length; i += n) out += add(text.slice(i, i + n));
    assert.equal(out, joinHan(text), `pieces of ${n}`);
  }
});

test("a Live answer is shown and spoken without the spaces, and the next one starts afresh", async () => {
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false, idleMs: 200 }), heard = [], shown = [];
  b.onVoice = (v) => { if (v.serverContent?.outputTranscription) heard.push(v.serverContent.outputTranscription.text); };
  const say = (text, end) => b.receive({ serverContent: { outputTranscription: { text }, ...(end && { turnComplete: true }) } });
  b.ws = { readyState: 1, close() {}, send: () => setImmediate(() => { say("已在右 "); say("侧解 答区 "); say("画出 V-T 图。 ", true); }) };
  const ask = () => b.turn({ messages: [{ role: "user", content: "go" }], tools: [], onText: (t) => shown.push(t) });
  assert.equal((await ask()).text, "已在右侧解答区画出 V-T 图。");
  assert.equal(shown.join(""), "已在右侧解答区画出 V-T 图。");
  assert.equal(heard.join(""), shown.join(""));
  b.sent = 0;
  assert.equal((await ask()).text, "已在右侧解答区画出 V-T 图。");
});
