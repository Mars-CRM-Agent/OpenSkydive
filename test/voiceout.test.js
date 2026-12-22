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

test("after a run ends, a spoken answer line counts on from its last generation", () => {
  const { v, cast } = voice();
  v.hear({}, audio("A1"));
  v.end("r1");
  v.hearRun("r1", audio("B1"));
  assert.deepEqual(cast.map((e) => e.gen), [1, 2]);
});

test("voice settings: catalog ids, names, Gemini speakers and genders resolve; defaults drop out; unknown values throw", async () => {
  const { cleanVoice, speechConfig, paceNote, voiceState, realtimeSpeaker, speechVoice, describeVoice } = await import("../src/agent/voiceconf.js");
  assert.deepEqual(cleanVoice({ name: "kore", pace: "slow" }), { name: "aurora", pace: "slow" });
  assert.deepEqual(cleanVoice({ name: "远山" }), { name: "yuanshan" });
  assert.deepEqual(cleanVoice({ name: "Atlas" }), { name: "atlas" });
  assert.deepEqual(cleanVoice({ name: "男声" }), { name: "river" }, "a male Gemini voice while on the Gemini default");
  assert.deepEqual(cleanVoice({ name: "male" }, "yuanshan"), { name: "chenguang" }, "another male voice of the current provider");
  assert.deepEqual(cleanVoice({ name: "女声" }, "yuanshan"), { name: "qinglan" });
  assert.equal(realtimeSpeaker({ name: "yuanshan" }), "zh_male_yunzhou_jupiter_bigtts");
  assert.equal(realtimeSpeaker({ name: "atlas" }), null);
  assert.equal(speechVoice({ name: "qinglan" }), "qinglan");
  assert.match(describeVoice("yuanshan"), /远山 \(男声, 豆包/);
  assert.equal(cleanVoice({ name: "default", pace: "normal" }), null);
  assert.throws(() => cleanVoice({ name: "Siri" }), /voice must be one of/);
  assert.throws(() => cleanVoice({ pace: "very" }), /pace must be one of/);
  assert.deepEqual(speechConfig({ name: "river" }), { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } } });
  assert.deepEqual(speechConfig({ name: "yuanshan" }), {}, "a Doubao voice leaves Gemini Live on its default");
  assert.deepEqual(speechConfig(null), {});
  assert.match(paceNote({ pace: "slow" }), /slowly/);
  assert.equal(paceNote({}), "");
  const s = voiceState({ voice: { name: "willow" } });
  assert.equal(s.name, "willow");
  assert.equal(s.voices[0].name, "");
  assert.deepEqual(s.voices.find((x) => x.name === "yuanshan"), { name: "yuanshan", label: { en: "Yuanshan", "zh-Hans": "远山", "zh-Hant": "遠山" }, style: { en: "Resonant", "zh-Hans": "磁性", "zh-Hant": "磁性" }, gender: "male", provider: "doubao" });
  assert.equal(s.voices.length, 14);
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
  assert.match(await changeSettings({ voice_name: "男声" }), /voice: River \(male|voice: River/);
  assert.deepEqual(saved.at(-1), { name: "river" });
  assert.match(await changeSettings({ voice_name: "current" }), /you speak in River/);
  assert.equal(saved.length, 2, "current changes nothing");
  await changeSettings({ voice_volume: "quieter" }, async (u) => opened.push(u));
  assert.deepEqual(opened, ["openskydive://set?voiceVolume=down"]);
  assert.match(settingsChange({ voice_volume: "150" }).error, /percent from 0 to 100/);
  assert.deepEqual(settingsChange({ voice_name: "default" }).voice, { name: "" });
});

test("a generation that repeats the last answer is cut after its first words, and nothing more of it goes out", () => {
  const cast = [];
  const v = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => "r1" });
  const done = { serverContent: { turnComplete: true } };
  v.hear({}, said("结果是 5499。"));
  v.hear({}, done);
  v.hear({}, audio("B1"));
  v.hear({}, said("结果是 5499"));
  v.hear({}, audio("B2"));
  v.hear({}, done);
  v.hear({}, said("还需要别的吗"));
  assert.deepEqual(cast.map((e) => [e.gen, e.flush ?? e.audio ?? e.text]), [[1, "结果是 5499。"], [2, "B1"], [2, "结果是 5499"], [2, "repeat"], [3, "还需要别的吗"]]);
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
