import { test } from "node:test";
import assert from "node:assert/strict";
import { MarsRelay } from "../src/voice/mars-relay.js";

// Mars Voice settles text in pieces that can end mid-word; the apps must get one utterance per sentence.
test("settled pieces become one utterance at a sentence end; before that they are partial text", () => {
  const out = [];
  const relay = new MarsRelay(() => ({ send() {}, stop() {}, close() {} }), (r) => out.push(r), () => {}, { words: (c) => c, pcm16: () => Buffer.alloc(0) });
  relay.open("test");
  const b = relay.burst;
  relay.message(b, { type: "text", final: "打开相册，不对，打", interim: "" });
  relay.message(b, { type: "text", final: "打开相册，不对，打开计算器，算一下3 x 7。", interim: "" });
  relay.message(b, { type: "text", final: "打开相册，不对，打开计算器，算一下3 x 7。然后", interim: "关" });
  relay.message(b, { type: "done", text: "打开相册，不对，打开计算器，算一下3 x 7。然后关掉" });
  relay.close();
  assert.deepEqual(out.filter((r) => r.is_final).map((r) => r.text), ["打开相册，不对，打开计算器，算一下3 x 7。", "然后关掉"]);
  assert.deepEqual(out.filter((r) => !r.is_final).map((r) => r.text), ["打开相册，不对，打", "", "然后关"]);
});

test("a burst that closes without done still delivers what it settled", () => {
  const out = [];
  let end;
  const relay = new MarsRelay((_m, onEnd) => { end = onEnd; return { send() {}, stop() {}, close() {} }; }, (r) => out.push(r), () => {}, { words: (c) => c, pcm16: () => Buffer.alloc(0) });
  relay.open("test");
  relay.message(relay.burst, { type: "text", final: "打开备忘录", interim: "" });
  end({ code: null });
  relay.close();
  assert.deepEqual(out.filter((r) => r.is_final).map((r) => r.text), ["打开备忘录"]);
});

// The gate's 2 s of silence already ended the speech: the apps send such text at once (endpoint), never a sentence
// end inside a burst that is still open, nor text settled while the speaker started again.
test("text of a burst stopped on trailing silence is an endpoint; a sentence end mid-burst is not", () => {
  const out = [];
  const relay = new MarsRelay(() => ({ send() {}, stop() {}, close() {} }), (r) => out.push(r), () => {}, { words: (c) => c, pcm16: () => Buffer.alloc(0) });
  relay.open("test");
  const b = relay.burst;
  relay.message(b, { type: "text", final: "打开计算器。", interim: "" });
  relay.stop("trailing silence");
  relay.message(b, { type: "done", text: "打开计算器。算一下三乘七" });
  relay.open("test");
  const c = relay.burst;
  relay.stop("trailing silence");
  relay.open("test"); // the speaker started again before c settled
  relay.message(c, { type: "done", text: "然后关掉" });
  relay.close();
  assert.deepEqual(out.filter((r) => r.is_final).map((r) => [r.text, !!r.endpoint]), [["打开计算器。", false], ["算一下三乘七", true], ["然后关掉", false]]);
});
