// On-device first (src/voice/local-first.js): a Mars Voice take with prefer=local runs on the on-device model,
// says so once before any text, and goes to Mars Voice only when that model cannot open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openLocalFirst } from "../src/voice/local-first.js";

const params = new URLSearchParams({ model: "mars", fallback: "auto", prefer: "local", phrases: "Mars,Orca" });

test("the take runs on the on-device model, with one notice first and the user's words", async () => {
  const out = [], opened = [];
  const voice = { async open(id, onResult, opts) {
    opened.push({ id, opts });
    return { feed: () => {}, done: () => onResult({ type: "result", text: "打开 Mars", is_final: true, is_eof: true }), close: () => {} };
  } };
  let cloud = 0;
  const s = await openLocalFirst({ voice, fallbackId: "x-asr-zh-en-offline", params, onResult: (r) => out.push(r), openCloud: async () => { cloud++; } });
  s.done();
  assert.equal(cloud, 0);
  assert.deepEqual(opened, [{ id: "x-asr-zh-en-offline", opts: { hotwords: "Mars,Orca" } }]);
  assert.deepEqual(out.map((r) => r.type === "notice" ? `notice:${r.reason}:${r.model}` : r.text), ["notice:local-first:x-asr-zh-en-offline", "打开 Mars"]);
});

test("a model that cannot open hands the take to Mars Voice, without a notice", async () => {
  const out = [];
  const voice = { open: async () => { throw new Error("runtime missing"); } };
  const cloudStream = { feed() {}, done() {}, close() {} };
  const s = await openLocalFirst({ voice, fallbackId: "qwen3-asr-0.6b", params, onResult: (r) => out.push(r), openCloud: async (cb) => { cb({ type: "result", text: "云端" }); return cloudStream; } });
  assert.equal(s, cloudStream);
  assert.deepEqual(out.map((r) => r.type), ["result"]);
});
