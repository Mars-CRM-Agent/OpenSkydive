import { test } from "node:test";
import assert from "node:assert/strict";
import { VoiceOut, voiceOf } from "../src/agent/voiceout.js";

const audio = (data) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data } }] } } });
const said = (text) => ({ serverContent: { outputTranscription: { text } } });

function voice(run = "r1") {
  const cast = [];
  let t = 1000;
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => run, now: () => t });
  return { v, cast, tick: (ms) => { t += ms; } };
}

test("voiceOf reads Gemini Live audio, transcription and interruptions, and Doubao audio events", () => {
  assert.deepEqual(voiceOf(audio("QQ==")).audio, [{ data: "QQ==", rate: 24000 }]);
  assert.equal(voiceOf(said("好的")).text, "好的");
  assert.equal(voiceOf({ serverContent: { interrupted: true } }).flush, "interrupted");
  assert.equal(voiceOf({ toolCallCancellation: { ids: ["a"] } }).flush, "cancelled");
  assert.equal(voiceOf({ toolCall: { functionCalls: [] } }).done, true);
  assert.deepEqual(voiceOf({ type: "response.output_audio.delta", delta: "AA==" }).audio, [{ data: "AA==", rate: 24000 }]);
  assert.equal(voiceOf({ type: "response.output_text.delta", delta: "你好" }).text, "你好");
  assert.equal(voiceOf({ type: "response.canceled" }).flush, "interrupted");
  // Text-only messages and tool calls carry no voice.
  assert.deepEqual(voiceOf({ serverContent: { modelTurn: { parts: [{ text: "x" }] } } }).audio, []);
});

test("a generation's audio and words go out under one gen; the next generation counts up", () => {
  const { v, cast } = voice();
  v.hear({}, audio("A1"));
  v.hear({}, said("好的，"));
  v.hear({}, { serverContent: { turnComplete: true } });
  v.hear({}, audio("B1"));
  assert.deepEqual(cast.map((e) => [e.gen, e.audio ?? e.text]), [[1, "A1"], [1, "好的，"], [2, "B1"]]);
  assert.ok(cast.every((e) => e.type === "voice" && e.run_id === "r1" && e.seq === undefined));
});

test("an interruption flushes the generation that spoke, once, and later audio is a new generation", () => {
  const { v, cast } = voice();
  v.hear({}, { serverContent: { interrupted: true } }); // nothing said yet: nothing to flush
  v.hear({}, audio("A1"));
  v.hear({}, { serverContent: { interrupted: true } });
  v.hear({}, audio("B1"));
  assert.deepEqual(cast.map((e) => [e.gen, e.flush ?? e.audio]), [[1, "A1"], [1, "interrupted"], [2, "B1"]]);
});

test("a brain without an unfinished run says nothing (a chat planner never reaches here)", () => {
  const { v, cast } = voice(null);
  v.hear({}, audio("A1"));
  assert.deepEqual(cast, []);
});

test("what was said is an echo line for 15 s, one line per generation", () => {
  const { v, tick } = voice();
  v.hear({}, said("好的，正在"));
  v.hear({}, said("打开计算器"));
  v.hear({}, { serverContent: { turnComplete: true } });
  v.hear({}, said("结果是 5499"));
  assert.deepEqual(v.lately(), ["好的，正在打开计算器", "结果是 5499"]);
  tick(16_000);
  assert.deepEqual(v.lately(), []);
});

test("an ended run keeps nothing: its next generation starts over", () => {
  const { v, cast } = voice();
  v.hear({}, audio("A1"));
  v.end("r1");
  v.hear({}, audio("B1"));
  assert.deepEqual(cast.map((e) => e.gen), [1, 1]);
});
