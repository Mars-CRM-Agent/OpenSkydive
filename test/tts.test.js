import { test } from "node:test";
import assert from "node:assert/strict";
import { SpokenLines, SPEECH_PATH } from "../src/agent/tts.js";
import { VoiceOut } from "../src/agent/voiceout.js";

// A RunManager stand-in: one run, the account, the voice channel.
function harness({ live = false, speak = true, token = "osd_t", reply } = {}) {
  const cast = [];
  const runs = { runs: new Map([["r1", { instruction: "打开计算器", speak, live }]]), rt: { account: { token }, cfg: { account: { api: "https://mars.example/api/openskydive/" } } }, cast: (ev) => cast.push(ev) };
  runs.voice = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => null });
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url: String(url), init }); return reply(); };
  return { lines: new SpokenLines(runs, { fetch }), cast, calls };
}
const body = (events) => [new TextEncoder().encode(events.map((e) => JSON.stringify(e)).join("\n") + "\n")];
const ok = (events) => ({ ok: true, status: 200, body: body(events) });

test("a line goes to the account's speech route with the device token, and plays as voice events", async () => {
  const { lines, cast, calls } = harness({ reply: () => ok([{ type: "started" }, { type: "audio", pcm: "AAA=" }, { type: "audio", pcm: "BBB=" }, { type: "done", seconds: 1.2, credits: 0.06 }]) });
  await lines.say("r1", "好的，正在打开计算器");
  assert.equal(calls[0].url, `https://mars.example${SPEECH_PATH}`);
  assert.equal(calls[0].init.headers.authorization, "Bearer osd_t");
  assert.deepEqual(JSON.parse(calls[0].init.body), { text: "好的，正在打开计算器", voice: "aurora", lang: "zh-CN" });
  assert.deepEqual(cast.map((e) => [e.gen, e.text ?? e.audio]), [[1, "好的，正在打开计算器"], [1, "AAA="], [1, "BBB="]]);
  assert.deepEqual(lines.spent, [{ run: "r1", credits: 0.06, seconds: 1.2 }]);
});

test("only runs that asked for voice and have no live voice of their own speak", () => {
  assert.equal(harness({ reply: () => ok([]) }).lines.wants("r1"), true);
  assert.equal(harness({ live: true, reply: () => ok([]) }).lines.wants("r1"), false);
  assert.equal(harness({ speak: false, reply: () => ok([]) }).lines.wants("r1"), false);
});

test("signed out, a refusal or a network failure stays silent and tells the apps once; a refusal pauses the calls", async () => {
  const out = harness({ token: null, reply: () => ok([]) });
  await out.lines.say("r1", "x");
  assert.deepEqual(out.cast, [{ type: "voice", run_id: "r1", error: "signed_out" }]);
  const plan = harness({ reply: () => ({ ok: false, status: 402, json: async () => ({ error: "plan_required" }) }) });
  await plan.lines.say("r1", "一");
  await plan.lines.say("r1", "二");
  assert.equal(plan.calls.length, 1);
  assert.deepEqual(plan.cast, [{ type: "voice", run_id: "r1", error: "plan_required" }]);
  await plan.lines.say("r2", "三"); // a later run during the pause is told the same reason, without a call
  assert.equal(plan.calls.length, 1);
  assert.deepEqual(plan.cast.at(-1), { type: "voice", run_id: "r2", error: "plan_required" });
  const net = harness({ reply: () => { throw new Error("offline"); } });
  await net.lines.say("r1", "x");
  assert.deepEqual(net.cast, [{ type: "voice", run_id: "r1", error: "network" }]);
});

test("a final event of a voiced run joins the summary, spoken cut for speech when the stretch of work ends", async () => {
  const { lines, calls } = harness({ reply: () => ok([{ type: "audio", pcm: "AAA=" }, { type: "done" }]) });
  lines.observe({ type: "status", run_id: "r1", state: "planning" });
  lines.observe({ type: "tool", run_id: "r1", name: "open_app", args: { app: "Calculator" }, state: "started" });
  lines.observe({ type: "final", run_id: "r1", ok: true, text: "好的，**结果** 是 5499。" });
  assert.equal(calls.length, 0, "nothing is said as the run starts, works or the moment it ends");
  lines.summary.flush();
  await lines.queues.get("r1");
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].init.body).text, "结果 是 5499。");
});

test("an interrupted run's end (Error: steered, Stopped.) is never said as its result", async () => {
  const { lines, calls } = harness({ reply: () => ok([{ type: "audio", pcm: "AAA=" }, { type: "done" }]) });
  lines.observe({ type: "final", run_id: "r1", ok: false, text: "Error: steered" });
  lines.observe({ type: "final", run_id: "r1", ok: false, text: "Stopped." });
  lines.summary.flush();
  await lines.queues.get("r1");
  assert.equal(calls.length, 0);
});

test("a steered run's answers to the earlier instructions are said with its last one, in one line", async () => {
  const { lines, calls } = harness({ reply: () => ok([{ type: "audio", pcm: "AAA=" }, { type: "done" }]) });
  const ev = (e) => lines.observe({ run_id: "r1", ...e });
  ev({ type: "text", delta: "12 × 8 " }); ev({ type: "text", delta: "是 96。" }); ev({ type: "turn", n: 2, tool_calls: [] });
  ev({ type: "status", state: "planning", message: "steered" });
  ev({ type: "text", delta: "看一下" }); ev({ type: "turn", n: 3, tool_calls: ["press_key"] });
  ev({ type: "text", delta: "加上一百是 196。" }); ev({ type: "turn", n: 4, tool_calls: [] });
  ev({ type: "status", state: "planning", message: "verifying" }); // the judge sent this answer back: not kept
  ev({ type: "status", state: "planning", message: "steered" });
  ev({ type: "final", ok: true, text: "已将计算器清零。" });
  lines.summary.flush();
  await lines.queues.get("r1");
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].init.body).text, "12 × 8 是 96。已将计算器清零。");
});

test("a preview asks the route for the voice's free sample and returns the whole clip", async () => {
  const { SpokenLines } = await import("../src/agent/tts.js");
  const calls = [];
  const body = [JSON.stringify({ type: "started" }), JSON.stringify({ type: "audio", pcm: Buffer.from([1, 2]).toString("base64") }),
    JSON.stringify({ type: "audio", pcm: Buffer.from([3]).toString("base64") }), JSON.stringify({ type: "done", credits: 0 })].join("\n");
  const fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(body, { status: 200 }); };
  const runs = { runs: new Map(), rt: { account: { token: "osd_t" }, cfg: { account: { api: "https://mars.example/" } } }, cast: () => {} };
  const lines = new SpokenLines(runs, { fetch });
  assert.deepEqual(await lines.preview("yuanshan", "zh"), { audio: Buffer.from([1, 2, 3]).toString("base64"), rate: 24000 });
  assert.deepEqual(JSON.parse(calls[0].init.body), { preview: true, voice: "yuanshan", lang: "zh" });
  assert.equal(calls[0].url, "https://mars.example/api/openskydive/v1/speech");
  runs.rt.account = null;
  assert.deepEqual(await lines.preview("yuanshan"), { error: "signed_out" });
});

test("a live run's words without audio are spoken without casting the words again, only when the app wants voice", async () => {
  const { lines, cast, calls } = harness({ live: true, reply: () => ok([{ type: "started" }, { type: "audio", pcm: "AAA=" }, { type: "done", seconds: 1, credits: 0.05 }]) });
  await lines.unvoiced("r1", "计算结果是 5,499。", 7);
  assert.equal(JSON.parse(calls[0].init.body).text, "计算结果是 5,499。");
  assert.deepEqual(cast.map((e) => [e.gen, e.text ?? e.audio]), [[7, "AAA="]], "only the audio, under the live generation's number");
  const quiet = harness({ live: true, speak: false, reply: () => ok([]) });
  await quiet.lines.unvoiced("r1", "不出声");
  assert.equal(quiet.calls.length, 0);
});

test("a screenshot-mode planner's key is tried as a Gemini key only when it is one: signed out, others are told signed_out", async () => {
  const out = harness({ token: null, reply: () => ok([]) });
  out.lines.runs.runs.get("r1").brain = { apiKey: "osa_install", hosted: false, baseUrl: "https://mars.example/api/openskydive/v1/gateway" }; // free credits
  await out.lines.say("r1", "x");
  assert.equal(out.calls.length, 0);
  assert.deepEqual(out.cast, [{ type: "voice", run_id: "r1", error: "signed_out" }]);
  const plan = harness({ reply: () => ({ ok: false, status: 402, json: async () => ({ error: "credits_exhausted" }) }) });
  plan.lines.runs.runs.get("r1").brain = { apiKey: "osd_device", hosted: false, baseUrl: "https://mars.example/api/openskydive/v1/gateway" }; // hosted gateway
  await plan.lines.say("r1", "x");
  assert.equal(plan.calls.length, 1);
  assert.deepEqual(plan.cast, [{ type: "voice", run_id: "r1", error: "credits_exhausted" }]);
  const own = harness({ token: null, reply: () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: "QUFB" } }] } }] }) }) });
  own.lines.runs.runs.get("r1").brain = { apiKey: "gk_own", hosted: false, baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" }; // the user's own Gemini key
  await own.lines.say("r1", "x");
  assert.equal(own.calls.length, 1);
  assert.match(own.calls[0].url, /generativelanguage\.googleapis\.com/);
  assert.equal(own.calls[0].init.headers["x-goog-api-key"], "gk_own");
  assert.ok(own.cast.some((e) => e.audio === "QUFB") && !own.cast.some((e) => e.error));
});

test("a BYOK Gemini Live run signed out of Mars falls back to direct Gemini TTS when Live returns text only", async () => {
  const cast = [];
  const logs = [];
  const runs = {
    runs: new Map([["r1", { instruction: "画面里有什么", speak: true, live: true, brain: { apiKey: "gk_test", hosted: false } }]]),
    rt: { account: null, cfg: { account: {}, agent: { voice: { name: "aurora" } } } },
    cast: (ev) => cast.push(ev),
  };
  runs.voice = new VoiceOut({ cast: (ev) => cast.push(ev), runOf: () => null });
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: "QUFB" } }] } }] }),
    };
  };
  const lines = new SpokenLines(runs, { fetch, log: (s) => logs.push(s) });
  await lines.unvoiced("r1", "画面上是终端窗口。", 3);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /gemini-2\.5-flash-preview-tts:generateContent$/);
  assert.ok(!calls[0].url.includes("key="), "never put API key in URL query string");
  assert.equal(calls[0].init.headers["x-goog-api-key"], "gk_test");
  const reqBody = JSON.parse(calls[0].init.body);
  assert.equal(reqBody.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Kore");
  assert.deepEqual(cast, [{ type: "voice", run_id: "r1", gen: 3, audio: "QUFB", rate: 24000 }]);
  assert.ok(logs.every((l) => !l.includes("gk_test")), "never log API key");
});

test("a line that only repeats the one before would be muted, so it is not requested or billed", async () => {
  const { lines, calls } = harness({ reply: () => ok([{ type: "audio", pcm: "AAA=" }, { type: "done", credits: 0.1 }]) });
  await lines.say("r1", "好的，按你说的改");
  await lines.say("r1", "好的，按你说的改");
  await lines.say("r1", "好的，按你说的改");
  assert.equal(calls.length, 1);
  await lines.say("r1", "还在处理，请稍等");
  await lines.say("r1", "好的，按你说的改");
  assert.equal(calls.length, 3, "a line said again after another one is heard, so it is spoken");
});
