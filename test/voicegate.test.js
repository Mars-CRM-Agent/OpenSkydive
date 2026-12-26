import { test } from "node:test";
import assert from "node:assert/strict";
import { VoiceOut } from "../src/agent/voiceout.js";
import { HOLD_MS } from "../src/agent/voicegate.js";

const audio = (data) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data } }] } } });
const said = (text) => ({ serverContent: { outputTranscription: { text } } });
const done = { serverContent: { turnComplete: true } };
const call = { toolCall: { functionCalls: [{ name: "mark_screen", args: {} }] } };

function gate({ speaks = true, claimOk = () => true } = {}) {
  const cast = [], lines = [];
  let t = 1000;
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1", now: () => t, speaks: () => speaks, claimOk: (run, text) => claimOk(text), unvoiced: (run, text, gen) => lines.push([text, gen]) });
  return { v, cast, lines, tick: (ms) => { t += ms; }, heard: () => cast.filter((e) => e.audio).map((e) => e.audio) };
}

test("the first audio waits until four characters of its words are known, then plays with them", () => {
  const { v, cast } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("已标"));
  assert.deepEqual(cast, []);
  v.hear({}, said("出三处。"));
  v.hear({}, audio("A2"));
  assert.deepEqual(cast.map((e) => e.audio ?? e.text), ["A1", "已标出三处。", "A2"]);
});

test("words that lag the audio hold it at most HOLD_MS", () => {
  const { v, heard, tick } = gate();
  v.hear({}, audio("A1"));
  tick(HOLD_MS);
  v.hear({}, audio("A2"));
  assert.deepEqual(heard(), ["A1", "A2"]);
});

test("an answer opening with 好的 is not played; its words without the opening are spoken through tts.js", () => {
  const { v, heard, lines } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("好的，已为您"));
  v.hear({}, audio("A2"));
  v.hear({}, said("打开计算器。"));
  v.hear({}, done);
  assert.deepEqual(heard(), []);
  assert.deepEqual(lines, [["已为您打开计算器。", null]]);
});

test("without voice from the app (no tts line possible) an opening 好的 still plays rather than nothing", () => {
  const { v, heard } = gate({ speaks: false });
  v.hear({}, audio("A1"));
  v.hear({}, said("好的，计算器已打开。"));
  assert.deepEqual(heard(), ["A1"]);
});

test("a generation that calls a tool says nothing, and one cut by its tool call stops where the call comes", () => {
  const { v, cast, heard } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("正在"));
  v.hear({}, call);
  assert.deepEqual(heard(), []);
  v.hear({}, done); // the bare turnComplete that follows a tool call
  v.hear({}, audio("B1"));
  v.hear({}, said("我先看一下屏幕内容"));
  v.hear({}, call);
  assert.deepEqual(cast.filter((e) => e.flush).map((e) => e.flush), ["tool"]);
});

test("a check turn's answer that repeats the result is dropped whole; the result is said once", () => {
  const { v, heard } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("已标出两处重点。"));
  v.hear({}, done);
  v.hear({}, audio("B1"));
  v.hear({}, said("已为您标出两处重点。"));
  v.hear({}, audio("B2"));
  v.hear({}, done);
  v.hear({}, audio("C1"));
  v.hear({}, said("我已成功标出两处重点，还需要我做点什么吗？"));
  v.hear({}, done);
  assert.deepEqual(heard(), ["A1"]);
});

test("a closing offer is cut where it starts", () => {
  const { v, cast } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("计算器已切到前台。"));
  v.hear({}, audio("A2"));
  v.hear({}, said("您还有其他吩咐吗？"));
  v.hear({}, audio("A3"));
  assert.deepEqual(cast.map((e) => e.flush ?? e.audio ?? e.text), ["A1", "计算器已切到前台。", "A2", "offer"]);
});

test("a claim no tool of the run backs is never played", () => {
  const { v, heard, lines } = gate({ claimOk: (t) => !/已经重新标好/.test(t) });
  v.hear({}, audio("A1"));
  v.hear({}, said("已经重新标好了。"));
  v.hear({}, done);
  assert.deepEqual(heard(), []);
  assert.deepEqual(lines, []);
  // The answer after the run was sent back and really marked plays: the false one did not count as said.
  v.hear({}, audio("B1"));
  v.hear({}, said("已标出回复所在的位置。"));
  assert.deepEqual(heard(), ["B1"]);
});

test("held words of a generation the user talks over are never said", () => {
  const { v, cast, lines } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("好的"));
  v.hear({}, { serverContent: { interrupted: true } });
  v.hear({}, done);
  assert.deepEqual(cast, []);
  assert.deepEqual(lines, []);
});

test("a greeting or a question is answered as usual", () => {
  const { v, heard } = gate();
  v.hear({}, audio("A1"));
  v.hear({}, said("你好，我是 OpenSkydive。"));
  v.hear({}, done);
  assert.deepEqual(heard(), ["A1"]);
});

test("Doubao's voice and tts.js lines are not gated", () => {
  const { v, cast } = gate();
  v.hear({}, { type: "response.output_audio.delta", delta: "D1" });
  v.hearRun("r1", audio("T1"));
  assert.deepEqual(cast.map((e) => e.audio), ["D1", "T1"]);
});

test("after the result, a check turn's fragment (fewer than four characters) is not played", () => {
  const { v, heard } = gate();
  v.hear({}, said("计算器已打开。"));
  v.hear({}, audio("A1"));
  v.hear({}, done);
  v.hear({}, audio("B1"));
  v.hear({}, said("calculator."));
  v.hear({}, done);
  assert.deepEqual(heard(), ["A1"]);
});

test("an added instruction's answer that repeats the result and adds a number plays; the same result again does not", async () => {
  const { repeatOf } = await import("../src/agent/voicegate.js");
  assert.equal(repeatOf("12乘以8是96，再加上100是196。", "12乘以8是96。"), false);
  assert.equal(repeatOf("12乘以8等于96。", "12乘以8是96。"), true);
  assert.equal(repeatOf("计算器已经打开了。", "计算器已打开。"), true);
  assert.equal(repeatOf("计算器已清零。", "计算器已打开。"), false, "another result that shares words is new");
  assert.equal(repeatOf("已圈出两处。", "已圈出两处。"), true);
});

test("after the result, a short answer with a new number plays; a short one without does not", () => {
  const { v, heard } = gate();
  v.hear({}, said("计算器已打开。"));
  v.hear({}, audio("A1"));
  v.hear({}, done);
  v.hear({}, audio("B1"));
  v.hear({}, said("42。"));
  v.hear({}, done);
  v.hear({}, audio("C1"));
  v.hear({}, said("42。"));
  v.hear({}, done);
  assert.deepEqual(heard(), ["A1", "B1"]);
});

test("an instruction the user adds mid-run gets its own answer, even when it reads like the earlier one", () => {
  const { v, heard } = gate();
  v.hear({}, said("计算器已清零。"));
  v.hear({}, audio("A1"));
  v.hear({}, done);
  v.steered("r1");
  v.hear({}, audio("B1"));
  v.hear({}, said("计算器已清零。"));
  v.hear({}, done);
  assert.deepEqual(heard(), ["A1", "B1"]);
});
