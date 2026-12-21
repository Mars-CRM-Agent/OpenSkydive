// Cloud first, on-device fallback (src/voice/fallback.js): a Mars Voice take moves to the on-device model when
// Mars Voice refuses, fails, stays silent or never ends, and the on-device model hears the audio not yet settled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openWithFallback, pickFallback, FALLBACK_ORDER, defaultFallback, NO_CONNECT_MS, FINISH_MS } from "../src/voice/fallback.js";

const tick = () => new Promise((r) => setImmediate(r));

/** A VoiceModels stand-in: records what each opened stream heard. */
function fakeVoice(installed = ["x-asr-zh-en"], { supported = true } = {}) {
  const v = { opened: [], installs: [],
    list: () => ({ runtime: { supported }, models: [...FALLBACK_ORDER, "custom"].map((id) => ({ id, installed: installed.includes(id), state: "idle" })) }),
    install: (id) => v.installs.push(id),
    async open(id, onResult) {
      const s = { id, heard: 0, done: false, onResult, closed: false };
      v.opened.push(s);
      return { feed: (x) => { s.heard += x.length; }, done: () => { s.done = true; onResult({ type: "result", text: "本地", segment: 0, is_final: true, is_eof: true }); }, close: () => { s.closed = true; } };
    } };
  return v;
}

/** A Mars Voice stand-in: `behaviour` gets the result callback and the relay-like object. */
function fakeMars(behaviour = () => {}) {
  const m = { fed: 0, closed: false, done: false, burst: null };
  const open = async (_a, _p, onResult) => {
    m.onResult = onResult;
    behaviour(m);
    return Object.assign(m, { feed: (x) => { m.fed += x.length; }, done: () => { m.done = true; }, close: () => { m.closed = true; } });
  };
  return { m, open };
}

const chunk = (n = 1600) => new Float32Array(n).fill(0.1);

test("auto picks the best installed model and downloads the default when none is", () => {
  assert.equal(pickFallback(fakeVoice(["whisper-base", "x-asr-zh-en"]), "auto"), "x-asr-zh-en");
  assert.equal(pickFallback(fakeVoice(["x-asr-zh-en"]), "off"), null);
  assert.equal(pickFallback(fakeVoice(["x-asr-zh-en"]), "whisper-base"), null);
  assert.equal(pickFallback(fakeVoice(["custom"]), "auto"), "custom");
  const none = fakeVoice([]);
  assert.equal(pickFallback(none, "auto", () => {}, 32 * 2 ** 30), null);
  assert.deepEqual(none.installs, ["qwen3-asr-0.6b"]);
  const small = fakeVoice([]);
  pickFallback(small, "auto", () => {}, 8 * 2 ** 30);
  assert.deepEqual(small.installs, ["x-asr-zh-en-offline"]);
  assert.equal(defaultFallback(16 * 2 ** 30), "qwen3-asr-0.6b");
  assert.equal(pickFallback(fakeVoice([], { supported: false }), "auto"), null);
});

test("a refusal at the start goes on-device at once, with a notice and all the audio", async () => {
  const voice = fakeVoice();
  const out = [];
  const open = async () => { throw new Error("This month's credits are used up"); };
  const s = await openWithFallback({ account: {}, params: new URLSearchParams(), voice, fallbackId: "x-asr-zh-en", onResult: (r) => out.push(r), openMars: open });
  s.feed(chunk()); s.feed(chunk());
  s.done();
  await tick();
  assert.equal(out[0].type, "notice");
  assert.equal(out[0].model, "x-asr-zh-en");
  assert.equal(voice.opened[0].heard, 3200);
  assert.ok(out.at(-1).is_eof);
});

test("an error mid-take replays only the audio after the last settled text", async () => {
  const voice = fakeVoice();
  const { m, open } = fakeMars();
  const out = [];
  const s = await openWithFallback({ account: {}, params: new URLSearchParams(), voice, fallbackId: "x-asr-zh-en", onResult: (r) => out.push(r), openMars: open });
  s.feed(chunk(1000));
  m.onResult({ type: "result", text: "打开相册", segment: 0, is_final: true, is_eof: false });
  s.feed(chunk(600));
  m.onResult({ type: "error", message: "Mars Voice could not be reached" });
  await tick();
  s.feed(chunk(400));
  s.done();
  await tick();
  assert.equal(m.closed, true);
  assert.equal(voice.opened[0].heard, 1000);
  assert.deepEqual(out.map((r) => r.type === "notice" ? "notice" : r.text), ["打开相册", "notice", "本地"]);
  assert.ok(!out.some((r) => r.type === "error"));
  s.close();
});

test("no connection to the server soon after speech moves on-device; slow first words do not", async () => {
  let t = 1000;
  const voice = fakeVoice();
  const { m, open } = fakeMars();
  const out = [];
  const s = await openWithFallback({ account: {}, params: new URLSearchParams(), voice, fallbackId: "x-asr-zh-en", onResult: (r) => out.push(r), openMars: open, now: () => t });
  s.feed(chunk());
  m.burst = { opened: t, socket: { connected: true } };
  t += NO_CONNECT_MS * 2; // connected, no words yet: Mars Voice's first interim text takes about 4 s
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(out.length, 0);
  m.burst = { opened: t, socket: { connected: false } };
  t += NO_CONNECT_MS + 100;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(out[0]?.type, "notice");
  assert.equal(out[0].reason, "no connection");
  s.close();
});

test("a take that never ends after Done moves on-device and still ends", async () => {
  let t = 1000;
  const voice = fakeVoice();
  const { m, open } = fakeMars();
  const out = [];
  const s = await openWithFallback({ account: {}, params: new URLSearchParams(), voice, fallbackId: "x-asr-zh-en", onResult: (r) => out.push(r), openMars: open, now: () => t });
  s.feed(chunk());
  s.done();
  assert.equal(m.done, true);
  t += FINISH_MS + 100;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(out[0].reason, "no end");
  assert.ok(out.at(-1).is_eof);
  assert.equal(voice.opened[0].done, true);
});

test("a healthy Mars Voice take never touches the on-device model", async () => {
  const voice = fakeVoice();
  const { m, open } = fakeMars();
  const out = [];
  const s = await openWithFallback({ account: {}, params: new URLSearchParams(), voice, fallbackId: "x-asr-zh-en", onResult: (r) => out.push(r), openMars: open });
  s.feed(chunk());
  m.onResult({ type: "result", text: "好", segment: 0, is_final: true, is_eof: true });
  s.close();
  assert.equal(voice.opened.length, 0);
  assert.equal(m.fed, 1600);
  assert.deepEqual(out.map((r) => r.text), ["好"]);
});
