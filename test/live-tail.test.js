// The end of a spoken live generation (live-tail.js, realtime.js): a turnComplete that comes before the last words of
// its transcription waits for them, a steer tells the voice that the generation in flight is over, and the answer of
// a turn carries the words that came late (ROG retest of v0.1.61, 2026-12-27: "计算器已" for "计算器已打开。").
import { test } from "node:test";
import assert from "node:assert/strict";
import { LiveTail } from "../src/agent/live-tail.js";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { tailOf } from "../src/agent/realtime-turn.js";
import { VoiceOut } from "../src/agent/voiceout.js";

const audio = { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } }] } } };
const words = (text) => ({ serverContent: { outputTranscription: { text } } });
const complete = { serverContent: { turnComplete: true } };

function manual() {
  const timers = new Map(); let n = 0;
  return { set: (f) => { timers.set(++n, f); return n; }, clear: (id) => timers.delete(id), fire: () => { const fs = [...timers.values()]; timers.clear(); fs.forEach((f) => f()); }, get size() { return timers.size; } };
}

test("a turnComplete before the sentence ends waits for the late words, then goes", () => {
  const got = [], logs = [], timers = manual();
  const t = new LiveTail((v) => got.push(v), { log: (l) => logs.push(l), timers });
  [audio, words("计算器已"), complete].forEach((v) => t.push(v));
  assert.deepEqual(got, [audio, words("计算器已")], "the turnComplete is held");
  t.push(words("打开。"));
  assert.equal(got.at(-1).serverContent.outputTranscription.text, "打开。");
  timers.fire();
  assert.equal(got.at(-1), complete);
  assert.match(logs[0], /3 characters of transcription after turnComplete/);
});

test("a complete sentence, a generation without audio or a tool call is never held", () => {
  for (const seq of [[audio, words("计算器已打开。"), complete], [words("Done"), complete], [audio, words("正在"), { toolCall: { functionCalls: [] } }]]) {
    const got = [];
    const t = new LiveTail((v) => got.push(v), { timers: manual() });
    seq.forEach((v) => t.push(v));
    assert.equal(got.length, seq.length);
  }
});

test("anything but words releases a held turnComplete first, in order", () => {
  const got = [], t = new LiveTail((v) => got.push(v), { timers: manual() });
  [audio, words("结果是"), complete, audio].forEach((v) => t.push(v));
  assert.deepEqual(got.slice(-2), [complete, audio]);
});

test("the turn's answer has the words that came after turnComplete", async () => {
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false });
  tailOf(b).quietMs = 20;
  b.ws = { readyState: 1, send: () => setImmediate(() => { [audio, words("计算器已"), complete].forEach((v) => b.receive(v)); setTimeout(() => b.receive(words("打开。")), 5); }), close() {} };
  const r = await b.turn({ messages: [{ role: "user", content: "打开计算器" }], tools: [] });
  assert.equal(r.text, "计算器已打开。");
});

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
