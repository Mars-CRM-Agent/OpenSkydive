// The HTTP TTS branch (fork 2027-01-01): with cfg.agent.ttsUrl set, speak()/synth() go to the resident
// front instead of the account's speech route; the rate comes from the X-Sample-Rate header. Without the
// URL the account path is unchanged (tts.test.js covers it; one regression test here too).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SpokenLines, SPEECH_PATH } from "../src/agent/tts.js";
import { VoiceOut } from "../src/agent/voiceout.js";

// A RunManager stand-in: one run, no account token unless given, the HTTP front unless ttsUrl is null.
function harness({ ttsUrl = "http://127.0.0.1:8790/tts", token = null, voice, reply } = {}) {
  const cast = [];
  const runs = {
    runs: new Map([["r1", { instruction: "打开计算器", speak: true, live: false }]]),
    rt: { account: token ? { token } : null, cfg: { account: { api: "https://mars.example/api/openskydive/" }, agent: { ...(voice && { voice }), ...(ttsUrl && { ttsUrl }) } } },
    cast: (ev) => cast.push(ev),
  };
  runs.voice = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => null });
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url: String(url), init }); return reply(); };
  return { lines: new SpokenLines(runs, { fetch }), cast, calls };
}

// The front's answer: raw PCM16 body, its rate in X-Sample-Rate.
const pcmReply = ({ rate = 48000, pcm = "AAEC" } = {}) => ({
  ok: true, status: 200,
  headers: new Headers(rate ? { "x-sample-rate": String(rate) } : {}),
  arrayBuffer: async () => { const b = Buffer.from(pcm, "base64"); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
});

test("with ttsUrl set, the line is POSTed to the front and played as voice events at the header's rate", async () => {
  const { lines, cast, calls } = harness({ reply: () => pcmReply({ rate: 48000 }) });
  await lines.say("r1", "好的，正在打开计算器");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8790/tts");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { text: "好的，正在打开计算器", voice: "aurora", lang: "zh-CN" });
  const audio = cast.filter((e) => e.audio);
  assert.equal(audio.length, 1);
  assert.equal(audio[0].audio, "AAEC");
  assert.equal(audio[0].rate, 48000);
  assert.ok(cast.some((e) => e.text === "好的，正在打开计算器"), "the line's words precede its audio");
});

test("a missing X-Sample-Rate header falls back to 24000", async () => {
  const { lines, cast } = harness({ reply: () => pcmReply({ rate: 0 }) });
  await lines.say("r1", "x");
  assert.equal(cast.find((e) => e.audio).rate, 24000);
});

test("synth() and preview() go through the front as a whole line", async () => {
  const { lines, calls } = harness({ reply: () => pcmReply({ rate: 48000, pcm: "QUJD" }) });
  const got = await lines.synth("open the calculator");
  assert.deepEqual(got, { audio: "QUJD", rate: 48000 });
  assert.equal(calls[0].url, "http://127.0.0.1:8790/tts");
  assert.deepEqual(JSON.parse(calls[0].init.body), { text: "open the calculator", voice: "aurora", lang: "en" });
});

test("a refusal or a network failure at the front stays silent and tells the apps once", async () => {
  const bad = harness({ reply: () => ({ ok: false, status: 500 }) });
  await bad.lines.say("r1", "x");
  assert.deepEqual(bad.cast, [{ type: "voice", run_id: "r1", error: "http_500" }]);
  const net = harness({ reply: () => { throw new Error("offline"); } });
  await net.lines.say("r1", "x");
  assert.deepEqual(net.cast, [{ type: "voice", run_id: "r1", error: "network" }]);
  const empty = harness({ reply: () => pcmReply({ pcm: "" }) });
  await empty.lines.say("r1", "x");
  assert.deepEqual(empty.cast, [{ type: "voice", run_id: "r1", error: "speech_failed" }]);
});

test("a body read failure after headers returns {error: 'network'} and does not reject", async () => {
  // Server responds with headers but the body read fails (connection drops mid-body)
  const bodyFail = harness({
    reply: () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "x-sample-rate": "48000" }),
      arrayBuffer: async () => { throw new Error("connection reset"); },
    }),
  });
  await bodyFail.lines.say("r1", "x");
  assert.deepEqual(bodyFail.cast, [{ type: "voice", run_id: "r1", error: "network" }]);

  // synth() should also return {error} instead of rejecting
  const synthFail = harness({
    reply: () => ({
      ok: true,
      status: 200,
      headers: new Headers({}),
      arrayBuffer: async () => { throw new Error("body truncated"); },
    }),
  });
  const result = await synthFail.lines.synth("test");
  assert.deepEqual(result, { error: "network" });
});

test("without ttsUrl the account's speech route is used, as before (signed out stays silent)", async () => {
  const off = harness({ ttsUrl: null, reply: () => pcmReply() });
  await off.lines.say("r1", "x");
  assert.deepEqual(off.cast, [{ type: "voice", run_id: "r1", error: "signed_out" }]);
  assert.equal(off.calls.length, 0);
  const body = [new TextEncoder().encode(JSON.stringify({ type: "audio", pcm: "AAA=" }) + "\n" + JSON.stringify({ type: "done" }) + "\n")];
  const on = harness({ ttsUrl: null, token: "osd_t", reply: () => ({ ok: true, status: 200, body }) });
  await on.lines.say("r1", "x");
  assert.equal(on.calls[0].url, `https://mars.example${SPEECH_PATH}`);
  assert.equal(on.calls[0].init.headers.authorization, "Bearer osd_t");
});