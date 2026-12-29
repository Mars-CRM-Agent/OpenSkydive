// A steer ends the Live generation in flight (realtime-turn.js endGeneration, realtime.js): the voice is told the
// generation was interrupted, so the next answer speaks as a new generation instead of going on under one the app's
// barge-in already cut (Windows retest of v0.1.61, 2026-12-27: "计算器已计算器已 清零").
import { test } from "node:test";
import assert from "node:assert/strict";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { VoiceOut } from "../src/agent/voiceout.js";

const audio = { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } }] } } };
const words = (text) => ({ serverContent: { outputTranscription: { text } } });
const complete = { serverContent: { turnComplete: true } };

test("a steer ends the voice's generation: the next answer is a new generation, not more of the old one", async () => {
  const cast = [];
  const vo = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "run" });
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false });
  b.onVoice = (v) => vo.hear(b, v);
  const ctl = new AbortController();
  b.ws = { readyState: 1, send: () => setImmediate(() => { b.receive(audio); b.receive(words("12乘以8是96，再加上100是196。")); ctl.abort(new Error("steered")); }), close() {} };
  await assert.rejects(b.turn({ messages: [{ role: "user", content: "再加上100" }], tools: [], signal: ctl.signal }), /steered/);
  assert.ok(cast.some((e) => e.gen === 1 && e.flush === "interrupted"), "the app drops the rest of generation 1");
  b.ws = { readyState: 1, send: () => setImmediate(() => { b.receive(audio); b.receive(words("现在是15:35。")); b.receive(complete); }), close() {} };
  await b.turn({ messages: [{ role: "user", content: "再加上100" }, { role: "user", content: "现在几点了？" }], tools: [] });
  const later = cast.filter((e) => e.text === "现在是15:35。");
  assert.equal(later.length, 1);
  assert.equal(later[0].gen, 2);
});
