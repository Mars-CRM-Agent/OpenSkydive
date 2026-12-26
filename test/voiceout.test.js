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
  v.hear({}, said("计算器已打开。"));
  v.hear({}, { serverContent: { turnComplete: true } });
  v.hear({}, audio("B1"));
  v.hear({}, said("现在是下午三点。"));
  v.hear({}, { serverContent: { turnComplete: true } });
  assert.deepEqual(cast.map((e) => [e.gen, e.audio ?? e.text]), [[1, "A1"], [1, "计算器已打开。"], [2, "B1"], [2, "现在是下午三点。"]]);
  assert.ok(cast.every((e) => e.type === "voice" && e.run_id === "r1" && e.seq === undefined));
});

test("an interruption flushes the generation that spoke, once, and later audio is a new generation", () => {
  const { v, cast } = voice();
  v.hear({}, { serverContent: { interrupted: true } }); // nothing said yet: nothing to flush
  v.hear({}, audio("A1"));
  v.hear({}, said("画面上是终端"));
  v.hear({}, { serverContent: { interrupted: true } });
  v.hear({}, audio("B1"));
  v.hear({}, said("画面上是浏览器"));
  assert.deepEqual(cast.filter((e) => !e.text).map((e) => [e.gen, e.flush ?? e.audio]), [[1, "A1"], [1, "interrupted"], [2, "B1"]]);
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
  v.hear({}, said("另一题结果是 5499"));
  v.hear({}, { serverContent: { turnComplete: true } });
  assert.deepEqual(v.lately(), ["好的，正在打开计算器", "另一题结果是 5499"]);
  tick(16_000);
  assert.deepEqual(v.lately(), []);
});

test("after a run ends, a spoken answer line counts on from its last generation", () => {
  const { v, cast } = voice();
  v.hear({}, audio("A1"));
  v.hear({}, said("结果是 5499"));
  v.end("r1");
  v.hearRun("r1", audio("B1"));
  assert.deepEqual(cast.map((e) => e.gen), [1, 1, 2]);
});

test("a later generation that repeats the run's result is held whole and dropped; one with new words plays", () => {
  const cast = [];
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1" });
  const done = { serverContent: { turnComplete: true } };
  v.hear({}, said("结果是 5499。"));
  v.hear({}, done);
  v.hear({}, audio("B1"));
  v.hear({}, said("结果是 5499"));
  v.hear({}, audio("B2"));
  v.hear({}, done);
  v.hear({}, audio("C1"));
  v.hear({}, said("未完成：计算器没有响应。"));
  v.hear({}, done);
  assert.deepEqual(cast.map((e) => [e.gen, e.flush ?? e.audio ?? e.text]), [[1, "结果是 5499。"], [2, "C1"], [2, "未完成：计算器没有响应。"]]);
});

test("the last seconds of voice are kept for a connection that opens only now, and age out", () => {
  let t = 1000;
  const v = new VoiceOut({ cast: () => {}, runOf: () => "r1", now: () => t });
  v.remember({ type: "voice", run_id: "r1", gen: 1, audio: "A1" });
  t += 5000;
  v.remember({ type: "voice", run_id: "r1", gen: 1, audio: "A2" });
  assert.deepEqual(v.recent().map((e) => e.audio), ["A1", "A2"]);
  t += 4000;
  assert.deepEqual(v.recent().map((e) => e.audio), ["A2"]);
});

test("change_settings: voice and pace go to the service's config, volume to the app", async () => {
  const { changeSettings, setVoiceSaver, settingsChange } = await import("../src/agent/appsettings.js");
  const saved = [];
  const opened = [];
  let now = { name: "aurora" };
  setVoiceSaver((v) => { saved.push(v); now = { name: v.name ?? now.name, pace: v.pace }; return now; }, () => now);
  const note = await changeSettings({ voice_name: "kore", voice_pace: "slow" }, async (u) => opened.push(u));
  assert.deepEqual(saved, [{ name: "aurora", pace: "slow" }]);
  assert.deepEqual(opened, []);
  assert.match(note, /new voice now.*slowly/);
  assert.match(await changeSettings({ voice_name: "男声" }), /voice: 溪流（男声，Gemini/);
  assert.deepEqual(saved.at(-1), { name: "river" });
  assert.match(await changeSettings({ voice_name: "current" }), /you speak in 溪流（男声，Gemini/);
  assert.equal(saved.length, 2, "current changes nothing");
  await changeSettings({ voice_volume: "quieter" }, async (u) => opened.push(u));
  assert.deepEqual(opened, ["openskydive://set?voiceVolume=down"]);
  assert.match(settingsChange({ voice_volume: "150" }).error, /percent from 0 to 100/);
  assert.deepEqual(settingsChange({ voice_name: "default" }).voice, { name: "" });
});

test("a live generation that ends with words and no audio is handed on to be spoken; one with audio is not", () => {
  const cast = [];
  const unvoiced = [];
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1", unvoiced: (run, text, gen) => unvoiced.push([run, text, gen]) });
  const brain = {};
  v.hear(brain, { serverContent: { outputTranscription: { text: "计算结果是 " } } });
  v.hear(brain, { serverContent: { outputTranscription: { text: "5,499。" } } });
  v.hear(brain, { serverContent: { generationComplete: true } });
  v.hear(brain, { serverContent: { turnComplete: true } });
  assert.deepEqual(unvoiced, [["r1", "计算结果是 5,499。", 1]]);
  v.hear(brain, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAA=" } }] }, outputTranscription: { text: "好的" } } });
  v.hear(brain, { serverContent: { generationComplete: true } });
  assert.equal(unvoiced.length, 1, "audio came, nothing to add");
  v.hearRun("r1", { serverContent: { outputTranscription: { text: "一句 TTS 的话" } } });
  v.hearRun("r1", { serverContent: { turnComplete: true } });
  assert.equal(unvoiced.length, 1, "a TTS line that failed is not sent back to TTS");
});

test("the fill-in plays under the silent generation's number while the live voice goes on in the next", () => {
  const cast = [];
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1", unvoiced: () => {} });
  v.hear({}, { serverContent: { outputTranscription: { text: "结果是 5,499。" } } });
  v.hear({}, { serverContent: { generationComplete: true } });
  v.hear({}, { serverContent: { turnComplete: true } });
  v.hear({}, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "LIVE" } }] }, outputTranscription: { text: "另外，时钟显示三点。" } } });
  v.fill("r1", 1, "FILL");
  v.hear({}, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "LIVE2" } }] } } });
  v.hear({}, { serverContent: { turnComplete: true } });
  assert.deepEqual(cast.filter((e) => e.audio).map((e) => [e.gen, e.audio]), [[1, "FILL"], [2, "LIVE"], [2, "LIVE2"]]);
});

test("an interrupted generation's partial words do not mute the replacement generation as a repeat", () => {
  const cast = [];
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1" });
  v.hear({}, audio("A1"));
  v.hear({}, said("画面上有快捷指令和浏览器"));
  v.hear({}, { serverContent: { interrupted: true } });
  v.hear({}, { serverContent: { turnComplete: true } });
  v.hear({}, audio("B1"));
  v.hear({}, said("画面上有快捷指令和浏览器，还有终端。"));
  v.hear({}, audio("B2"));
  assert.deepEqual(cast.filter((e) => e.flush).map((e) => [e.gen, e.flush]), [[1, "interrupted"]]);
  assert.deepEqual(cast.filter((e) => e.audio).map((e) => [e.gen, e.audio]), [[1, "A1"], [2, "B1"], [2, "B2"]]);
});

test("an interruption while a fill-in is in flight drops its late audio instead of overlapping", () => {
  const cast = [];
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1", unvoiced: () => {} });
  v.hear({}, said("画面上是终端。"));
  v.hear({}, { serverContent: { generationComplete: true } });
  v.hear({}, { serverContent: { turnComplete: true } });
  v.hear({}, { serverContent: { interrupted: true } });
  assert.equal(v.isFlushed("r1", 1), true);
  assert.equal(v.fill("r1", 1, "LATE"), false);
  assert.deepEqual(cast.filter((e) => e.audio), []);
});

test("a spoken brain's rule 7 gives the not-done marker per language, so no English marker is said in Chinese", async () => {
  const { spokenBase } = await import("../src/agent/voiceout.js");
  const { systemPromptFor } = await import("../src/agent/tools.js");
  const base = systemPromptFor("darwin");
  assert.ok(base.includes('start that answer with "NOT DONE:"'));
  const spoken = spokenBase(base);
  assert.ok(spoken.includes('start that answer with "未完成：" in Chinese or "NOT DONE:" in English'));
  assert.ok(!spoken.includes('start that answer with "NOT DONE:"'));
  assert.equal(spokenBase(undefined), "");
});
