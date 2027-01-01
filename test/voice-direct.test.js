// Voice-direct: the voice key's audio goes straight into a realtime run (voice-direct.js); the subtitle is only shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STEADY_MS, QUIET_MS } from "../src/agent/voice-direct-gate.js";
import { onlyAsksScreen } from "../src/apps/words.js";
import { DirectSession, NO_GATE_CN, DIRECT_INSTRUCTION, directInstruction, directConfig, directProvider, inMainland } from "../src/agent/voice-direct.js";
import { DoubaoBrain, LISTEN_NOTE } from "../src/agent/doubao.js";
import { fallbackRecognizer, toFloat, NO_LOCAL_MODEL } from "../src/agent/voice-direct-fallback.js";

const PROVIDERS = [{ name: "gemini-live", realtime: "gemini-live" }, { name: "doubao-live", realtime: "doubao" }];

test("off by default; mainland China picks Doubao and never Google", () => {
  assert.equal(directConfig({ agent: {} }).enabled, false);
  assert.equal(directConfig({ agent: { voiceDirect: true } }).enabled, true);
  assert.equal(directConfig({ agent: { voiceDirect: { enabled: true, region: "cn" } } }).region, "cn");
  assert.equal(inMainland("auto", "Asia/Shanghai"), true);
  assert.equal(inMainland("auto", "Asia/Singapore"), false);
  assert.equal(inMainland("global", "Asia/Shanghai"), false);
  assert.equal(directProvider(PROVIDERS, true).name, "doubao-live");
  assert.equal(directProvider(PROVIDERS, false).name, "gemini-live");
  assert.equal(directProvider([{ name: "gemini-live", realtime: "gemini-live" }], true), null, "no Gemini fallback in mainland China");
  assert.equal(fallbackRecognizer({ voice: null, mainland: true, account: { token: "t", store: { load: () => ({ account: { voice: { path: "/v" } } }) } } }), null, "no Mars Voice (Google) fallback in mainland China");
  assert.deepEqual(fallbackRecognizer({ voice: null, mainland: false, account: { token: "t", store: { load: () => ({ account: { voice: { path: "/v" } } }) } } }), { kind: "mars" });
  assert.match(NO_LOCAL_MODEL, /no voice model/);
  assert.equal(toFloat([Buffer.from([0x00, 0x40])])[0], 0.5);
});

// A run manager whose runs have a brain that opens when told; ws collects what the app would get.
function harness({ open = false, verdict = () => true, judgeFails = false, hearFails = false } = {}) {
  const out = [], sentAudio = [], started = [];
  const brain = { ws: { readyState: open ? 1 : 0 }, sendAudio(d) { if (this.ws.readyState !== 1) return false; sentAudio.push(d); return true; }, endAudio() { this.ended = true; } };
  const run = { id: "r1", brain, stats: { tool_calls: 0 }, said: [], thread: { push: (...a) => run.pushed = a }, stop() { this.stopped = true; } };
  let resolveClosed; run.closed = new Promise((r) => { resolveClosed = r; });
  const runs = { rt: { cfg: { agent: { voiceDirect: { enabled: true, region: "cn" } }, providers: PROVIDERS } }, active: null, start: (instruction, opts) => { started.push([instruction, opts]); runs.active = run; return run; }, intent: async (t) => ({ instruction: true, text: t }) };
  const ws = { send: (m) => out.push(JSON.parse(m)), close() { this.closed = true; } };
  // The gate's recognizer and judge (voice-direct-gate.js): say() is what the recognizer hears.
  let onResult = null; const asked = [];
  const gateDeps = {
    hear: async (o) => { if (hearFails) throw new Error("no recognizer"); onResult = o.onResult; return { feed() {}, done() { setImmediate(() => onResult({ is_eof: true })); }, close() {} }; },
    models: () => [{ model: "mars-1.8-ember" }],
    judge: async (m, t) => { asked.push(t); if (judgeFails) return { instruction: false, by: "gate" }; return { instruction: verdict(t), by: "model" }; },
  };
  const s = new DirectSession({ runs, ws, voice: null, gateDeps });
  const say = (text, final = true) => onResult?.({ text, is_final: final });
  return { s, out, sentAudio, started, run, brain, runs, asked, say, end: (r) => { run.result = r; resolveClosed(); } };
}
const loud = () => { const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(i % 2 ? 12000 : -12000, i * 2); return b; };

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// A take judged an instruction: the session opens (STEADY_MS after the recognizer's words held still).
async function opened(h) { h.s.start(); h.s.message(loud()); await tick(); h.say("帮我在 temu 后台看一下订单"); await tick(QUIET_MS + 100); }

test("a take judged an instruction starts a listening Doubao run; all of its speech goes in once it opens, in order", async () => {
  const h = harness();
  h.s.start();
  assert.deepEqual(h.out[0], { type: "ready", route: "brain" });
  h.s.message(loud()); h.s.message(loud());
  assert.equal(h.started.length, 0, "nothing opens before the take is judged");
  await tick(); h.say("帮我在 temu 后台看一下订单"); await tick(QUIET_MS + 100);
  assert.deepEqual(h.asked, ["帮我在 temu 后台看一下订单"]);
  assert.equal(h.started.length, 1);
  assert.deepEqual(h.started[0], [directInstruction("帮我在 temu 后台看一下订单"), { provider: "doubao-live", context: { input: "dictated" } }]);
  assert.equal(onlyAsksScreen(h.started[0][0]), false, "the run's words are no question about the screen");
  assert.equal(onlyAsksScreen(DIRECT_INSTRUCTION), false);
  assert.equal(h.run.direct, true); assert.equal(h.brain.listen, true); assert.equal(h.run.fallback, null);
  assert.deepEqual(h.out.slice(1).map((v) => v.type), ["transcript", "dispatch", "started"]);
  assert.equal(h.sentAudio.length, 0, "buffered while connecting");
  h.brain.ws.readyState = 1;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(h.sentAudio.length, 2, "the buffered speech went in");
  h.s.close();
});

test("the session's own transcription is only a subtitle, joined to the run's words as heard (kind voice)", async () => {
  const h = harness({ open: true });
  await opened(h);
  h.brain.onLive({ type: "conversation.item.input_audio_transcription.delta", delta: "打开 temu" });
  h.brain.onLive({ type: "conversation.item.input_audio_transcription.completed", transcript: "打开Temu后台" });
  const subs = h.out.filter((v) => v.type === "transcript");
  assert.deepEqual(subs.map((v) => [v.text, v.final]), [["帮我在 temu 后台看一下订单", false], ["打开 temu", false], ["打开Temu后台", true]], "the gate's words first, then the session's");
  assert.deepEqual(h.run.said, ["打开Temu后台"]);
  assert.deepEqual(h.run.pushed[1], { kind: "voice", run: "r1" });
  h.s.message("Done");
  assert.equal(h.brain.ended, true);
  h.s.close();
});

test("a session that failed after a tool ran is never replayed", async () => {
  const h = harness({ open: true });
  let fell = false;
  h.s.fallback = async () => { fell = true; };
  await opened(h);
  h.end({ ok: false, state: "error", text: "Error: doubao-live: session closed (1006 )", tool_calls: 2 });
  await new Promise((r) => setImmediate(r));
  assert.equal(fell, false);
  const g = harness({ open: true });
  g.s.fallback = async () => { fell = true; };
  await opened(g);
  g.end({ ok: false, state: "error", text: "Error: doubao-live: websocket failed (HTTP 401 …)", tool_calls: 0 });
  await new Promise((r) => setImmediate(r));
  assert.equal(fell, true, "nothing ran yet: the take goes the usual way");
  h.s.close(); g.s.close();
});

test("Doubao in direct mode: the user's audio unmutes and streams in 20 ms packets; no cue starts a turn", async () => {
  const sent = [];
  class Sock { constructor() { this.readyState = 1; Sock.last = this; setImmediate(() => this.onopen?.()); } send(m) { const v = JSON.parse(m); sent.push(v); if (v.type === "session.create") setImmediate(() => this.onmessage?.({ data: JSON.stringify({ type: "session.created" }) })); } close() { this.readyState = 3; } }
  const b = new DoubaoBrain({ name: "db", apiKey: "k", idleMs: 5000 }, { WebSocket: Sock, cue: async () => { throw new Error("no cue in direct mode"); }, pace: 0 });
  b.direct = true; b.listen = true;
  const turn = b.turn({ messages: [{ role: "system", content: "SYS" }, { role: "user", content: DIRECT_INSTRUCTION }], tools: [] });
  for (let i = 0; i < 500 && b.ws?.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 10)); // until it is open: a fixed 10 ms was too short on a busy CI machine
  assert.ok(sent[0].session.instructions.endsWith(LISTEN_NOTE));
  assert.ok(!/Act on this now/.test(sent[0].session.instructions));
  assert.equal(b.sendAudio(Buffer.alloc(1280).toString("base64")), true);
  assert.deepEqual(sent.slice(1).map((v) => v.type), ["input_audio_mute.commit", "input_audio_unmute.commit", "input_audio_buffer.append", "input_audio_buffer.append"]);
  Sock.last.onmessage({ data: JSON.stringify({ type: "response.function_call_arguments.done", items: [{ call_id: "c1", name: "open_app", arguments: "{\"app\":\"msedge\"}" }] }) });
  const r = await turn;
  assert.equal(r.toolCalls[0].function.name, "open_app");
  b.endAudio();
  assert.deepEqual(sent.slice(-2).map((v) => v.type), ["input_audio_buffer.commit", "input_audio_mute.commit"]);
  b.close();
});

test("Doubao in direct mode: a first turn with no speech ends instead of speaking a cue", async () => {
  class Sock { constructor() { this.readyState = 1; setImmediate(() => this.onopen?.()); } send(m) { const v = JSON.parse(m); if (v.type === "session.create") setImmediate(() => this.onmessage?.({ data: JSON.stringify({ type: "session.created" }) })); } close() {} }
  const b = new DoubaoBrain({ name: "db", apiKey: "k", idleMs: 30 }, { WebSocket: Sock, cue: async () => { throw new Error("no cue"); }, pace: 0 });
  b.direct = true;
  await assert.rejects(b.turn({ messages: [{ role: "system", content: "S" }, { role: "user", content: DIRECT_INSTRUCTION }], tools: [] }), /no speech heard/);
});

// The live gate (founder 2026-12-26): Ember judges a take before any live session opens (voice-direct-gate.js).
test("talk opens no session and no run: the app hears it was ignored", async () => {
  const h = harness({ verdict: () => false });
  h.s.start(); h.s.message(loud()); await tick(); h.say("好的好的，那就明天上午十点见");
  h.s.message("Done");
  await tick(20);
  assert.equal(h.started.length, 0);
  assert.deepEqual(h.asked, ["好的好的，那就明天上午十点见"]);
  assert.deepEqual(h.out.slice(-2).map((v) => v.type), ["ignored", "end"]);
});

test("a take ended before its verdict came opens the session after a yes, sends all of it, then ends the audio", async () => {
  const h = harness({ open: true });
  h.s.start(); h.s.message(loud()); h.s.message(loud()); await tick(); h.say("把这页翻译成英文");
  h.s.message("Done");
  await tick(20);
  assert.equal(h.started.length, 1);
  assert.equal(h.sentAudio.length, 2, "the whole take, from its first word");
  assert.equal(h.brain.ended, true);
  h.s.close();
});

test("a judge that fails twice opens nothing; a clear short command needs no model", async () => {
  const h = harness({ judgeFails: true });
  h.s.start(); h.s.message(loud()); await tick(); h.say("帮我看看这个表格哪里不对"); h.s.message("Done"); await tick(20);
  assert.equal(h.started.length, 0);
  assert.equal(h.out.at(-2).type, "ignored");
  const q = harness({ judgeFails: true });
  q.s.start(); q.s.message(loud()); await tick(); q.say("打开计算器"); await tick(QUIET_MS + 100);
  assert.deepEqual(q.asked, [], "no model call");
  assert.equal(q.started.length, 1);
  q.s.close();
});

test("a take into a run whose session is open is not judged; no recognizer in mainland China refuses the take", async () => {
  const h = harness({ open: true });
  await opened(h);
  const s2 = new DirectSession({ runs: h.runs, ws: { send() {}, close() {} }, gateDeps: { hear: async () => { throw new Error("must not hear"); } } });
  h.run.direct = true;
  s2.start(); s2.message(loud());
  assert.equal(h.started.length, 1, "no second run");
  assert.equal(h.sentAudio.length >= 2, true, "heard by the open session");
  const m = harness({ hearFails: true }), errs = [];
  m.s.ws.send = (x) => errs.push(JSON.parse(x));
  m.s.start(); m.s.message(loud()); await tick(5);
  assert.equal(m.started.length, 0);
  assert.equal(errs.at(-1).type, "error");
  assert.equal(errs.at(-1).error, NO_GATE_CN);
  h.s.close(); s2.close();
});

test("a bare verb heard while the user pauses opens nothing ahead; the whole take is judged at its end", async () => {
  const h = harness({ verdict: () => false });
  h.s.start(); h.s.message(loud()); await tick(); h.say("打开", false); await tick(QUIET_MS + 100);
  assert.equal(h.started.length, 0, "no session on the partial \"打开\"");
  h.say("我昨天打开了那个盒子"); h.s.message("Done"); await tick(20);
  assert.equal(h.started.length, 0);
  assert.deepEqual(h.asked.at(-1), "我昨天打开了那个盒子");
});

test("a session opened ahead that fails runs the whole take's transcription, never the partial the gate had", async () => {
  const h = harness();
  await opened(h);
  assert.equal(h.s.wholeWords, undefined, "opened ahead: no final words yet");
  const g = harness();
  g.s.start(); g.s.message(loud()); await tick(); g.say("把这页翻译成英文"); g.s.message("Done"); await tick(20);
  assert.equal(g.s.wholeWords, "把这页翻译成英文", "judged at the end: its words are whole");
  h.s.close(); g.s.close();
});

test("the switch is read from config.json as it is now (the Windows labs switch writes it while the service runs)", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { currentDirectConfig } = await import("../src/agent/voice-direct.js");
  const file = join(mkdtempSync(join(tmpdir(), "vd-")), "config.json");
  writeFileSync(file, JSON.stringify({ agent: {} }));
  const rt = { cfg: { file, agent: {}, providers: [] } };
  assert.equal(currentDirectConfig(rt).enabled, false);
  writeFileSync(file, JSON.stringify({ agent: { voiceDirect: { enabled: true, region: "global" } } }));
  assert.deepEqual(currentDirectConfig(rt), { enabled: true, region: "global", brain: "parallel" });
});

test("words steady at a comma while the user goes on speaking open nothing ahead; the whole take is judged at its end", async () => {
  const h = harness({ verdict: (t) => !/透透气吧/.test(t) });
  h.s.start(); h.s.message(loud()); await tick(); h.say("打开窗户透透气", false);
  for (let i = 0; i < 8; i++) { await tick(100); h.s.message(loud()); } // still speaking after the steady half sentence
  assert.equal(h.started.length, 0, "no session on the half sentence");
  assert.deepEqual(h.asked, []);
  h.say("打开窗户透透气吧，今天太闷了"); h.s.message("Done"); await tick(20);
  assert.equal(h.started.length, 0);
  assert.equal(h.out.at(-2).type, "ignored");
});

test("after the take ends, a final sent after that end settles the words without waiting for the end of the stream", async () => {
  const { DirectGate, SETTLE_MS } = await import("../src/agent/voice-direct-gate.js");
  let onResult;
  const g = new DirectGate({ runs: { rt: {} }, provider: {}, deps: {
    hear: async (o) => { onResult = o.onResult; return { feed() {}, done() {}, close() {} }; }, // no end-of-stream at all
    models: () => [{ model: "ember" }], judge: async () => ({ instruction: true, by: "model" }) } });
  await g.start();
  onResult({ text: "打开计算器", is_final: true }); // before the end: not enough on its own
  const t0 = Date.now();
  const ending = g.end();
  onResult({ text: "，算一下 128 乘 46", is_final: true });
  const v = await ending;
  assert.equal(v.words, "打开计算器，算一下 128 乘 46");
  assert.ok(Date.now() - t0 < 1500, `settled in ${Date.now() - t0} ms, not the 4 s end-of-stream wait`);
  assert.ok(Date.now() - t0 >= SETTLE_MS - 20);
});

test("a preopened Mars-Live socket is taken once while usable; a closed one is dropped; other providers get none", async () => {
  const { preopenLive, takePreopen, whenOpen } = await import("../src/agent/live-preopen.js");
  assert.equal(preopenLive({ name: "gemini-live", realtime: "gemini-live", baseUrl: "wss://x" }), null);
  const open = { readyState: 1 }, closed = { readyState: 3, close() { this.dropped = true; } };
  const b = { preopen: open };
  assert.equal(takePreopen(b), open);
  assert.equal(takePreopen(b), null, "taken once");
  b.preopen = closed;
  assert.equal(takePreopen(b), null);
  assert.equal(closed.dropped, true);
  await whenOpen(open, "t");
});

test("only a single clause passes without a model; words with a break inside go to the judge", async () => {
  const { oneClause } = await import("../src/agent/voice-direct-gate.js");
  assert.equal(oneClause("打开计算器"), true);
  assert.equal(oneClause("Open calculator."), true);
  assert.equal(oneClause("Open your mind a little, that's all I'm saying."), false);
  assert.equal(oneClause("打开计算器，算一下 128 乘 46"), false);
  const h = harness({ verdict: () => false });
  h.s.start(); h.s.message(loud()); await tick(); h.say("Search me, I have no idea where he went"); h.s.message("Done"); await tick(20);
  assert.deepEqual(h.asked, ["Search me, I have no idea where he went"], "asked the judge, not passed locally");
  assert.equal(h.started.length, 0);
});

// "改成介绍北京" was still being said when the model began to report the text on Shanghai, and the run ended with that
// report (test PC, 2027-01-01).
test("words spoken into a run while it answers keep it going, once per take; earlier words and noise do not", async () => {
  const at = Date.now();
  const session = (more) => { const h = harness({ open: true }); h.runs.active = Object.assign(h.run, { direct: true, result: null }); h.s.start(); h.s.bind(h.run, "steer"); Object.assign(h.s, more); return h; };
  const during = session({ quietSince: at, firstWords: at });
  h_answer(during, at - 1000);
  assert.equal(await during.run.unheard(), true, "the answer began before the words ended");
  assert.equal(await during.run.unheard(), false, "once per take");
  const before = session({ quietSince: at - 3000, firstWords: at });
  h_answer(before, at);
  assert.equal(await before.run.unheard(), false, "the answer is to these words");
  const noise = session({ quietSince: at });
  h_answer(noise, at - 1000);
  assert.equal(await noise.run.unheard(), false, "no words were heard");
  for (const h of [during, before, noise]) h.s.close();
  function h_answer(h, t) { h.run.brain.answerAt = t; }
});
