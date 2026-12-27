// A verdict-only judge answer is cut once "instruction" is read (intent.js): the reason's tokens are not waited for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyIntent } from "../src/agent/intent.js";

// Streams the chunks, then waits for the rest of a long answer until it is aborted.
const streaming = (chunks) => ({
  turn: ({ signal, onText }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }); // as ChatBrain: listening before it streams
    for (const c of chunks) onText?.(c);
    setTimeout(() => resolve({ text: chunks.join("") + ', "reason": "slow"}' }), 5000).unref();
  }),
});

test("the stream is cut at the verdict and the verdict stands", async () => {
  const t0 = Date.now();
  const v = await classifyIntent(streaming(['{"instr', 'uction": tr', "ue"]), "把标题圈起来");
  assert.equal(v.instruction, true);
  assert.equal(v.by, "model");
  assert.ok(Date.now() - t0 < 1000);
  assert.equal((await classifyIntent(streaming(['{"instruction":false'], ), "下一个例子更有意思")).instruction, false);
});

test("a rewrite or a join waits for the whole answer", async () => {
  const whole = { turn: async ({ onText }) => { onText?.('{"instruction": true'); return { text: '{"instruction": true, "reason": "x", "text": "画个圆", "joins": true}' }; } };
  const v = await classifyIntent(whole, "画个圆", {}, { rewrite: true });
  assert.equal(v.text, "画个圆");
  const j = await classifyIntent(whole, "画个圆", { before: "然后" }, {});
  assert.equal(j.joined, true);
});
