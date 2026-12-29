import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanVoice, describeVoice, offered, paceNote, realtimeSpeaker, refreshCatalog, speechConfig, speechVoice, voiceName, voiceState } from "../src/agent/voiceconf.js";

test("Gemini voices are offered by default; ids, names in any language, speakers and genders resolve", () => {
  assert.deepEqual(offered().map((x) => x.id), ["aurora", "willow", "lumen", "iris", "river", "atlas", "spark", "cedar"]);
  assert.deepEqual(cleanVoice({ name: "kore", pace: "slow" }), { name: "aurora", pace: "slow" });
  assert.deepEqual(cleanVoice({ name: "雪松" }), { name: "cedar" });
  assert.deepEqual(cleanVoice({ name: "寰宇的声音" }), { name: "atlas" });
  assert.deepEqual(cleanVoice({ name: "Atlas" }), { name: "atlas" });
  assert.deepEqual(cleanVoice({ name: "男声" }), { name: "river" }, "a male voice while on the female default");
  assert.deepEqual(cleanVoice({ name: "male" }, "river"), { name: "atlas" }, "another male voice than the current one");
  assert.deepEqual(cleanVoice({ name: "女声" }, "river"), { name: "aurora" });
  assert.deepEqual(cleanVoice({ name: "female" }), { name: "willow" }, "on the default, another female voice");
  assert.throws(() => cleanVoice({ name: "远山" }), /voice must be one of/, "a Doubao voice is not offered where Gemini is");
  assert.throws(() => cleanVoice({ name: "Siri" }), /voice must be one of/);
  assert.throws(() => cleanVoice({ pace: "very" }), /pace must be one of/);
  assert.equal(cleanVoice({ name: "default", pace: "normal" }), null);
  assert.equal(voiceName("默认"), "");
});

test("the speech route, Gemini Live and Doubao realtime each get the voice in their own terms", () => {
  assert.equal(speechVoice({ name: "cedar" }), "cedar");
  assert.equal(speechVoice({}), "aurora", "the default the apps show is the voice sent");
  assert.deepEqual(speechConfig({ name: "river" }), { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } } });
  assert.deepEqual(speechConfig({ name: "yuanshan" }), {}, "a Doubao voice leaves Gemini Live on its default");
  assert.deepEqual(speechConfig(null), { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } }, "live video speaks in the default the apps show");
  assert.equal(realtimeSpeaker({ name: "yuanshan" }), "zh_male_yunzhou_jupiter_bigtts");
  assert.equal(realtimeSpeaker({ name: "atlas" }), null);
  assert.match(paceNote({ pace: "slow" }), /slowly/);
  assert.equal(paceNote({}), "");
  assert.equal(describeVoice("cedar"), "雪松（男声，Gemini，稳重）");
  assert.equal(describeVoice("", false), "Aurora (female, Gemini, calm)");
});

test("GET /agent/voice lists the offered voices with name, gender and provider; the default is checked when none was picked", () => {
  const s = voiceState({});
  assert.equal(s.name, "aurora");
  assert.equal(s.voices.length, 8);
  assert.deepEqual(s.voices.find((x) => x.name === "cedar"), { name: "cedar", label: { en: "Cedar", "zh-Hans": "雪松", "zh-Hant": "雪松" }, style: { en: "Steady", "zh-Hans": "稳重", "zh-Hant": "穩重" }, gender: "male", provider: "gemini" });
  assert.equal(voiceState({ voice: { name: "willow" } }).name, "willow");
});

test("the server's offer replaces the list: mainland China gets Doubao voices and their default", async () => {
  const reply = { region: "mainland_china", default: "songyan", voices: [
    { id: "songyan", names: { en: "Pine Mist", "zh-CN": "松烟", "zh-TW": "松煙" }, gender: "male", provider: "doubao" },
    { id: "qinglan", names: { en: "Clear Mist", "zh-CN": "晴岚", "zh-TW": "晴嵐" }, gender: "female", provider: "doubao" },
    { id: "qiusheng", names: { en: "Autumn Sound", "zh-CN": "秋声", "zh-TW": "秋聲" }, descriptions: { "zh-CN": "低沉 · 男声" }, gender: "male", provider: "doubao" },
    { id: "bad id!", names: { en: "Bad" }, gender: "male", provider: "doubao" },
  ] };
  const fetch = async () => ({ ok: true, json: async () => reply });
  await refreshCatalog("https://mars.example/", fetch, { force: true });
  try {
    assert.deepEqual(offered().map((x) => x.id), ["songyan", "qinglan", "qiusheng"], "a voice this build did not list joins; a bad id does not");
    assert.equal(describeVoice("qiusheng"), "秋声（男声，豆包，低沉）");
    assert.deepEqual(cleanVoice({ name: "秋声" }), { name: "qiusheng" });
    assert.equal(voiceState({}).name, "songyan");
    assert.deepEqual(cleanVoice({ name: "女声" }), { name: "qinglan" });
  } finally {
    const gemini = { default: "aurora", voices: ["aurora", "willow", "lumen", "iris", "river", "atlas", "spark", "cedar"].map((id) => ({ id })) };
    await refreshCatalog("https://mars.example/", async () => ({ ok: true, json: async () => gemini }), { force: true });
  }
  assert.equal(offered().length, 8);
  await refreshCatalog("https://mars.example/", async () => { throw new Error("offline"); }, { force: true });
  assert.equal(offered().length, 8, "offline keeps the last offer");
});
